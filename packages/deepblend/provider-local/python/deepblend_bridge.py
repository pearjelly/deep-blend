"""DeepBlend Studio — the Blender-side bridge (SPEC §20 M6 "Blender Add-on" / "Live Bridge").

WHAT THIS IS
------------
One file with two entry points, and that is deliberate:

* **As a Blender add-on** (the GUI case): the user installs it, enables it, and their own Blender
  opens a local socket and shows a panel saying whether DeepBlend is attached. Every operation then
  runs in the Blender they are LOOKING AT, which is the whole point of the M6 item — the batch round
  trip stops being the only shape.
* **As a headless server** (the case a test can drive): `blender --background --python
  deepblend_bridge.py -- --socket <path>` serves exactly the same protocol with no GUI at all.

Two entry points rather than two files, because the protocol and the dispatch are one thing: a second
copy for the headless case would be a second answer to "what does compile_scene do", and it would rot
first because nothing runs it.

WHAT IT REUSES
--------------
`bootstrap.py`'s dispatch, unchanged: the same `ACTIONS` table, the same protocol-version check, the
same envelope builder, the same per-request process identity. This file adds a TRANSPORT (a socket)
and a GUI (a panel), not a second implementation.

THE PROTOCOL is the session protocol, one JSON document per line: the product sends
`{protocolVersion, jobId, action, payload?}`, this answers with the envelope bootstrap.py builds.
`{"action": "shutdown"}` closes the connection.

Owner: DeepBlend Studio — SPEC §20 M6
"""

import errno
import hashlib
import json
import ntpath
import os
import queue
import signal
import socket
import stat
import sys
import tempfile
import threading

try:
    import fcntl
except ImportError:
    fcntl = None

import bpy  # noqa: F401  — present in Blender; the import is what makes this an add-on module

def _find_bootstrap():
    """Import `bootstrap` from wherever it actually is, or say what to set.

    MEASURED PROBLEM, and it is the user's case rather than the test's: Blender COPIES an add-on into
    its own add-ons directory, so the file that lands there is this one ALONE — `bootstrap.py` is not
    beside it, and `import bootstrap` fails. The headless entry point never sees this, because there
    the file still sits in the package.

    So the search is: beside me (headless), then the directory an operator points at, then the one a
    user can paste into the add-on's preferences. When all three miss, the failure names the setting
    instead of raising an ImportError into a panel that shows nothing.
    """
    candidates = [os.path.dirname(os.path.abspath(__file__))]
    configured = os.environ.get("DEEPBLEND_BOOTSTRAP_DIR", "")
    if configured:
        candidates.append(configured)
    try:
        preferences = bpy.context.preferences.addons[__name__].preferences
        if getattr(preferences, "bootstrap_dir", ""):
            candidates.insert(0, preferences.bootstrap_dir)
    except Exception:
        # No preferences yet (headless, or before registration): the other two are enough.
        pass

    for candidate in candidates:
        if candidate and os.path.exists(os.path.join(candidate, "bootstrap.py")):
            if candidate not in sys.path:
                sys.path.insert(0, candidate)
            import bootstrap  # noqa: F401
            return sys.modules["bootstrap"]
    return None


bootstrap = _find_bootstrap()
BOOTSTRAP_PROBLEM = None if bootstrap is not None else (
    "bootstrap.py was not found. Set DEEPBLEND_BOOTSTRAP_DIR to the provider package's python "
    "directory (…/provider-local/python), or paste it into this add-on's preferences."
)

bl_info = {
    "name": "DeepBlend Studio Bridge",
    "author": "DeepBlend Studio",
    "version": (0, 2, 4),
    "blender": (4, 0, 0),
    "location": "View3D > Sidebar > DeepBlend",
    "description": "Serve DeepBlend operations inside this Blender, so the product drives the window you are looking at",
    "category": "Scene",
}

# The default socket path. One per workspace, so two stores on one machine do not collide — and the
# product passes its own path when it starts the headless server, so this default is only what the
# add-on uses when a user enables it with no configuration.
DEFAULT_SOCKET = os.path.join(os.path.expanduser("~"), ".deepblend-bridge.sock")

# THE PER-WORKSPACE CONVENTION, and the reason it exists: the global default above is ONE path for the
# whole machine, so two workspaces with a Blender each collide there — the second refuses now, which is
# honest but is still the user's problem to solve by hand. When a bridge knows its workspace, it can
# simply listen somewhere that belongs to that workspace, and the collision never happens.
#
# The path is inside `.deepblend/`, which is the store and is gitignored — a socket is a runtime object,
# not a source file, and it must never be committable.
WORKSPACE_SOCKET_RELATIVE = os.path.join(".deepblend", "bridge.sock")

# Shortening contract shared byte-for-byte with packages/deepblend/provider-local/lib/index.js.
# Keep this self-contained here because Blender copies deepblend_bridge.py alone into its add-ons dir.
SOCKET_PATH_VERSION = "deepblend.bridge.socket/v1"
SOCKET_NAME_PREFIX = "s-"
SOCKET_HASH_HEX_LEN = 32
_BSD_PLATFORMS = ("darwin", "freebsd", "openbsd", "netbsd", "dragonfly")
_LINUX_PLATFORMS = ("linux", "android")


def unix_socket_path_max_bytes(platform=None):
    """Usable AF_UNIX sun_path byte limit (reserving the trailing NUL byte)."""
    plat = (platform or sys.platform).lower()
    if plat.startswith("win") or any(plat.startswith(prefix) for prefix in _LINUX_PLATFORMS):
        return 107
    if any(plat.startswith(prefix) for prefix in _BSD_PLATFORMS):
        return 103
    return 103


def socket_path_byte_length(path):
    """Encoded filesystem byte length, not Python/UTF-16 character count."""
    return len(os.fsencode(path))


def _is_windows_named_pipe(path, platform=None):
    plat = (platform or sys.platform).lower()
    return plat.startswith("win") and path.lower().startswith("\\\\.\\pipe\\")


def _current_uid(uid=None):
    if uid is not None:
        return uid
    return os.getuid() if hasattr(os, "getuid") else None


def _user_tag(env=None, uid=None):
    environ = os.environ if env is None else env
    resolved_uid = _current_uid(uid)
    if resolved_uid is not None:
        return "uid:%d" % (resolved_uid,)
    username = (environ.get("USERNAME") or environ.get("USER") or "unknown").lower()
    return "user:%s" % (hashlib.sha256(username.encode("utf-8")).hexdigest()[:12],)


def _runtime_dir_leaf(user_tag):
    if user_tag.startswith("uid:"):
        return "db-%s" % (user_tag[4:],)
    return "db-%s" % (user_tag.split(":", 1)[-1],)


def _check_safe_directory(path, expected_uid=None, require_private=True):
    try:
        st = os.lstat(path)
    except OSError as exc:
        return False, str(exc)
    if stat.S_ISLNK(st.st_mode):
        return False, "path is a symlink"
    if not stat.S_ISDIR(st.st_mode):
        return False, "path is not a directory"
    if expected_uid is not None:
        if st.st_uid != expected_uid:
            return False, "owned by uid %d instead of %d" % (st.st_uid, expected_uid)
        mode = stat.S_IMODE(st.st_mode)
        if require_private and (mode & 0o077) != 0:
            return False, "permissions %s allow group/other access" % (oct(mode),)
        if (mode & 0o700) != 0o700:
            return False, "permissions %s do not grant owner rwx" % (oct(mode),)
    return True, None


def _ensure_safe_runtime_dir(path, expected_uid=None):
    resolved_uid = _current_uid(expected_uid)
    if resolved_uid is None:
        os.makedirs(path, exist_ok=True)
        return path
    created = False
    try:
        os.lstat(path)
    except FileNotFoundError:
        try:
            os.mkdir(path, 0o700)
            created = True
        except FileExistsError:
            pass
    if created:
        # Ensure owner rwx even under a restrictive process umask (e.g. 0700).
        os.chmod(path, 0o700)
    ok, reason = _check_safe_directory(path, expected_uid=resolved_uid, require_private=True)
    if not ok:
        raise RuntimeError(
            "unsafe DeepBlend runtime socket directory %s: %s. "
            "Fix its ownership/permissions or pass an explicit short path with DEEPBLEND_BRIDGE_SOCKET."
            % (path, reason)
        )
    return path


def _select_runtime_dir(platform=None, env=None, max_bytes=None, uid=None, runtime_dir=None):
    if runtime_dir is not None:
        return runtime_dir
    plat = (platform or sys.platform).lower()
    environ = os.environ if env is None else env
    limit = unix_socket_path_max_bytes(plat) if max_bytes is None else max_bytes
    expected_uid = _current_uid(uid)
    user_tag = _user_tag(env=environ, uid=uid)
    leaf = _runtime_dir_leaf(user_tag)
    sample_name = "%s%s.sock" % (SOCKET_NAME_PREFIX, "0" * SOCKET_HASH_HEX_LEN)

    if not plat.startswith("darwin") and not plat.startswith("win"):
        xdg = environ.get("XDG_RUNTIME_DIR", "")
        if isinstance(xdg, str) and xdg and os.path.isabs(xdg):
            xdg_ok, _ = _check_safe_directory(xdg, expected_uid=expected_uid, require_private=True)
            if xdg_ok:
                candidate_dir = os.path.join(xdg, "db")
                if socket_path_byte_length(os.path.join(candidate_dir, sample_name)) <= limit:
                    return candidate_dir
        return os.path.join("/tmp", leaf)

    if plat.startswith("win"):
        base = environ.get("TEMP") or environ.get("TMP") or tempfile.gettempdir()
        return ntpath.join(ntpath.normpath(base), leaf)

    # On macOS, /tmp is shared across Finder-launched Blender GUI and shell/Node processes even
    # when TMPDIR differs (e.g. /var/folders/... vs /tmp/...).
    return os.path.join("/tmp", leaf)


def _canonical_socket_key_path(socket_path, platform=None):
    plat = (platform or sys.platform).lower()
    if plat.startswith("win") and not sys.platform.startswith("win"):
        return ntpath.normpath(socket_path)
    return os.path.realpath(os.path.abspath(socket_path))


def _resolve_socket_info(socket_path, platform=None, env=None, uid=None, runtime_dir=None):
    if not isinstance(socket_path, str) or socket_path == "" or "\0" in socket_path:
        raise ValueError("socket path must be a non-empty string without NUL bytes")
    plat = (platform or sys.platform).lower()
    limit = unix_socket_path_max_bytes(plat)
    byte_length = socket_path_byte_length(socket_path)
    if _is_windows_named_pipe(socket_path, plat) or byte_length <= limit:
        return {
            "requested_path": socket_path,
            "resolved_path": socket_path,
            "shortened": False,
            "byte_length": byte_length,
            "max_bytes": limit,
            "runtime_dir": None,
        }
    user_tag = _user_tag(env=env, uid=uid)
    canonical = _canonical_socket_key_path(socket_path, platform=plat)
    payload = "%s\n%s\n%s" % (SOCKET_PATH_VERSION, user_tag, canonical)
    digest = hashlib.sha256(os.fsencode(payload)).hexdigest()[:SOCKET_HASH_HEX_LEN]
    target_dir = _select_runtime_dir(
        platform=plat, env=env, max_bytes=limit, uid=uid, runtime_dir=runtime_dir
    )
    join_fn = ntpath.join if plat.startswith("win") else os.path.join
    resolved = join_fn(target_dir, "%s%s.sock" % (SOCKET_NAME_PREFIX, digest))
    resolved_bytes = socket_path_byte_length(resolved)
    if resolved_bytes > limit:
        raise RuntimeError(
            "cannot shorten AF_UNIX socket path %s (%d bytes > limit %d bytes): runtime path %s is %d bytes. "
            "Set a shorter path with DEEPBLEND_BRIDGE_SOCKET."
            % (socket_path, byte_length, limit, resolved, resolved_bytes)
        )
    return {
        "requested_path": socket_path,
        "resolved_path": resolved,
        "shortened": True,
        "byte_length": byte_length,
        "max_bytes": limit,
        "runtime_dir": target_dir,
    }


def resolve_socket_path(socket_path, platform=None, env=None, uid=None, runtime_dir=None):
    """Return socket_path unchanged when it fits the platform byte cap, else a per-user short path."""
    return _resolve_socket_info(
        socket_path, platform=platform, env=env, uid=uid, runtime_dir=runtime_dir
    )["resolved_path"]


def default_socket_for(workspace):
    """Where a bridge should listen, given what it knows.

    A workspace it knows gives a path that belongs to that workspace; a workspace it does not know
    gives the machine-wide default, which is what every deployment had before this convention.
    """
    if isinstance(workspace, str) and workspace != "":
        return resolve_socket_path(os.path.join(workspace, WORKSPACE_SOCKET_RELATIVE))
    return resolve_socket_path(DEFAULT_SOCKET)


class _Bridge:
    """The serving state: one socket, one thread, and the last thing that happened."""

    def __init__(self, socket_path, options=None):
        self.options = options or {}
        self.requested_socket_path = socket_path
        info = _resolve_socket_info(
            socket_path,
            runtime_dir=self.options.get("runtime_dir"),
        )
        self.socket_path = info["resolved_path"]
        default_runtime_dir = _select_runtime_dir(runtime_dir=self.options.get("runtime_dir"))
        self._runtime_dir = info["runtime_dir"] or default_runtime_dir
        self._uses_runtime_dir = info["shortened"] or (
            os.path.dirname(self.socket_path) == self._runtime_dir
        )
        self._owns_socket = False
        self._socket_identity = None
        # WHICH WORKSPACE THIS BLENDER SERVES, when it was told. Empty means "not stated", which is
        # what every deployment did before this existed — and the product treats "not stated" as
        # "serves anything" rather than as a mismatch, so nothing that worked before stops working.
        #
        # WHY IT MATTERS: the socket path has a global default, so two workspaces on one machine can
        # point the product at the SAME Blender. Without this, the product in workspace B would drive
        # the Blender that workspace A's user is looking at, and the operations would land in a scene
        # nobody intended — silently, because both sides are behaving correctly.
        self.workspace = self.options.get("workspace") or ""
        self.server = None
        self.thread = None
        self.requests = 0
        self.last_action = None
        self.last_error = None
        self.connected = False
        self.pending = queue.Queue()
        self.connection = None
        self.timer = self._pump

    # -- lifecycle ---------------------------------------------------------

    def _lock_path(self):
        candidate = self.socket_path + ".lock"
        if socket_path_byte_length(os.path.basename(candidate)) <= 250:
            return candidate
        digest = hashlib.sha256(os.fsencode(self.socket_path)).hexdigest()[:SOCKET_HASH_HEX_LEN]
        lock_dir = _ensure_safe_runtime_dir(self._runtime_dir)
        return os.path.join(lock_dir, "l-%s.lock" % (digest,))

    def _acquire_start_lock(self):
        """Serialize stale-check/unlink/bind across concurrent starters without leaking lock files."""
        if fcntl is None:
            return None
        lock_path = self._lock_path()
        expected_uid = _current_uid()
        open_flags = os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0)
        for _ in range(20):
            fd = os.open(lock_path, open_flags, 0o600)
            try:
                st_fd = os.fstat(fd)
                if expected_uid is not None and st_fd.st_uid != expected_uid:
                    raise RuntimeError("unsafe lock file %s owned by uid %d" % (lock_path, st_fd.st_uid))
                fcntl.flock(fd, fcntl.LOCK_EX)
                try:
                    st_path = os.lstat(lock_path)
                except FileNotFoundError:
                    os.close(fd)
                    continue
                if (st_path.st_dev, st_path.st_ino) != (st_fd.st_dev, st_fd.st_ino):
                    os.close(fd)
                    continue
                return (fd, lock_path, (st_fd.st_dev, st_fd.st_ino))
            except Exception:
                os.close(fd)
                raise
        raise RuntimeError("could not acquire startup lock for %s" % (self.socket_path,))

    @staticmethod
    def _release_start_lock(handle):
        if handle is None:
            return
        fd, lock_path, identity = handle
        try:
            try:
                st_path = os.lstat(lock_path)
                if (st_path.st_dev, st_path.st_ino) == identity:
                    os.unlink(lock_path)
            except OSError:
                pass
        finally:
            try:
                os.close(fd)
            except OSError:
                pass

    def _already_serving_message(self):
        if self.socket_path != self.requested_socket_path:
            return (
                "another Blender is already serving %s (runtime socket %s). Give this one its own path with "
                "DEEPBLEND_BRIDGE_SOCKET (or the add-on's preferences), or stop the other bridge."
                % (self.requested_socket_path, self.socket_path)
            )
        return (
            "another Blender is already serving %s. Give this one its own path with "
            "DEEPBLEND_BRIDGE_SOCKET (or the add-on's preferences), or stop the other bridge."
            % (self.socket_path,)
        )

    def _ready_payload(self):
        payload = {
            "kind": "ready",
            "pid": os.getpid(),
            "socket": self.socket_path,
            "workspace": self.workspace,
        }
        if self.socket_path != self.requested_socket_path:
            payload["requestedSocket"] = self.requested_socket_path
        return payload

    def start(self):
        # THREE STATES, NOT TWO. A socket path that exists is either a LIVE bridge or the file a dead
        # one left behind, and the difference decides everything.
        #
        # MEASURED, and this is why: two workspaces on one machine both enabled the add-on, and the
        # SECOND bridge unlinked the first's socket file, bound its own, and announced `ready` — so the
        # first Blender became unreachable while still believing it was listening, and the second
        # reported success. That is the failure this repository keeps paying for: something other than
        # what was asked, reported as fine.
        limit = unix_socket_path_max_bytes()
        byte_len = socket_path_byte_length(self.socket_path)
        if byte_len > limit:
            raise RuntimeError(
                "AF_UNIX path %s is %d bytes (limit %d). Set a shorter path with DEEPBLEND_BRIDGE_SOCKET."
                % (self.socket_path, byte_len, limit)
            )
        if self._uses_runtime_dir:
            _ensure_safe_runtime_dir(os.path.dirname(self.socket_path))
        else:
            # A workspace-derived path lives inside `.deepblend/`, which may not exist yet on a machine
            # where the product has never run — and `bind` does not create directories.
            parent = os.path.dirname(self.socket_path)
            if parent and not os.path.isdir(parent):
                os.makedirs(parent, exist_ok=True)

        lock_handle = self._acquire_start_lock()
        try:
            if self.server is not None:
                raise RuntimeError(self._already_serving_message())
            if os.path.lexists(self.socket_path):
                st = os.lstat(self.socket_path)
                if stat.S_ISDIR(st.st_mode):
                    raise RuntimeError("socket path %s is a directory, not a socket." % (self.socket_path,))
                if self._uses_runtime_dir and stat.S_ISLNK(st.st_mode):
                    raise RuntimeError(
                        "refusing symlink at runtime socket path %s." % (self.socket_path,)
                    )
                expected_uid = _current_uid()
                if self._uses_runtime_dir and expected_uid is not None and st.st_uid != expected_uid:
                    raise RuntimeError(
                        "refusing runtime socket %s owned by uid %d." % (self.socket_path, st.st_uid)
                    )
                if self._someone_is_listening():
                    raise RuntimeError(self._already_serving_message())
                # Nothing answers, so it is the file a process that died left behind. Refusing here would
                # leave the user with no way forward except deleting a file they cannot see.
                os.unlink(self.socket_path)

            server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            bound = False
            bound_identity = None
            try:
                try:
                    server.bind(self.socket_path)
                except OSError as exc:
                    if exc.errno == errno.EADDRINUSE:
                        raise RuntimeError(self._already_serving_message()) from exc
                    raise
                bound = True
                st_bound = os.lstat(self.socket_path)
                bound_identity = (st_bound.st_dev, st_bound.st_ino)
                if hasattr(os, "getuid"):
                    os.chmod(self.socket_path, 0o600)
                server.listen(4)
            except Exception:
                try:
                    server.close()
                except Exception:
                    pass
                if bound and bound_identity is not None:
                    try:
                        st_now = os.lstat(self.socket_path)
                        if (st_now.st_dev, st_now.st_ino) == bound_identity:
                            os.unlink(self.socket_path)
                    except OSError:
                        pass
                raise

            self.server = server
            self._socket_identity = bound_identity
            self._owns_socket = True
        finally:
            self._release_start_lock(lock_handle)

        self.thread = threading.Thread(target=self._serve, name="deepblend-bridge", daemon=True)
        self.thread.start()
        if not bpy.app.background:
            bpy.app.timers.register(self.timer, first_interval=0.01, persistent=True)

    def _dispatch_pending(self, timeout=0):
        """Run Blender API calls on the main thread; the socket thread only does I/O."""
        try:
            job = self.pending.get(timeout=timeout)
        except queue.Empty:
            return
        try:
            job["answer"] = bootstrap._session_dispatch(job["request"], self.options)
        except Exception as exc:
            job["answer"] = bootstrap.build_envelope(None, None, None, {
                "code": "BLENDER_SCRIPT_ERROR", "message": bootstrap.error_text(exc),
            }, [], [])
        finally:
            job["done"].set()

    def _pump(self):
        if self.server is None:
            return None
        self._dispatch_pending()
        return 0.01

    @staticmethod
    def derive_workspace(open_file):
        """The workspace a Blender belongs to, read from the file it has open — or nothing at all.

        WHY THIS IS A DERIVATION AND NOT A GUESS. A checkpoint the product wrote lives at
        `<workspace>/.deepblend/projects/<id>/revisions/<rev>/scene.blend`, so a Blender that has one
        of those open IS working in that workspace — the path says so, in the product's own layout.
        Anything else (an empty path, a file the user made themselves, a project laid out differently)
        returns nothing, and nothing is what the product treats as "serves anything".

        THAT ASYMMETRY IS THE POINT: a bridge that states a workspace it cannot be sure of would be
        refused by the product for a mismatch the user did not cause, and the fix would look like a
        configuration problem when it is a wrong guess. Silence is the honest answer when the path does
        not say.
        """
        if not isinstance(open_file, str) or open_file == "":
            return ""
        marker = os.sep + ".deepblend" + os.sep
        head, separator, _ = open_file.partition(marker)
        if separator == "" or head == "":
            return ""
        return head

    def _someone_is_listening(self):
        """Whether a live bridge is behind this path, rather than a file left by a dead one."""
        try:
            st = os.lstat(self.socket_path)
        except FileNotFoundError:
            return False
        if not stat.S_ISSOCK(st.st_mode) and not stat.S_ISLNK(st.st_mode):
            return False
        probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        probe.settimeout(1.0)
        try:
            probe.connect(self.socket_path)
            return True
        except (ConnectionRefusedError, FileNotFoundError):
            return False
        except OSError as exc:
            if exc.errno in (errno.ECONNREFUSED, errno.ENOENT, getattr(errno, "ENOTSOCK", -1)):
                return False
            # Busy backlog, timeout, or permission errors fail closed so a live bridge is not unlinked.
            return True
        except Exception:
            return True
        finally:
            try:
                probe.close()
            except Exception:
                pass

    def stop(self):
        if not bpy.app.background and bpy.app.timers.is_registered(self.timer):
            bpy.app.timers.unregister(self.timer)
        if self.connection is not None:
            try:
                self.connection.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        try:
            if self.server is not None:
                self.server.close()
        except Exception:
            pass
        self.server = None
        if self.thread is not None and self.thread is not threading.current_thread():
            self.thread.join(timeout=1.0)
        self.thread = None
        if self._owns_socket:
            try:
                st = os.lstat(self.socket_path)
                if self._socket_identity is None or (st.st_dev, st.st_ino) == self._socket_identity:
                    os.unlink(self.socket_path)
            except OSError:
                pass
            self._owns_socket = False
            self._socket_identity = None

    # -- serving -----------------------------------------------------------

    def _serve(self):
        while self.server is not None:
            try:
                connection, _ = self.server.accept()
            except Exception:
                return
            self.connected = True
            self.connection = connection
            try:
                self._converse(connection)
            except Exception as exc:
                self.last_error = bootstrap.error_text(exc)
            finally:
                self.connected = False
                self.connection = None
                try:
                    connection.close()
                except Exception:
                    pass

    def _converse(self, connection):
        """One connection: a handshake, then a line in and an envelope out, until the peer stops.

        THE HANDSHAKE IS THE SESSION PROTOCOL'S OWN, and it took a hang to notice it was missing: the
        headless entry point printed `{"kind": "ready"}` to stdout at startup, and a CONNECTION got
        nothing — so the product's `BlenderSession.ready()` waited forever on a peer that was already
        serving. A transport that answers the same conversation has to open it the same way.
        """
        connection.sendall((json.dumps(self._ready_payload()) + "\n").encode("utf-8"))
        buffer = b""
        while True:
            chunk = connection.recv(65536)
            if not chunk:
                return
            buffer += chunk
            while b"\n" in buffer:
                line, buffer = buffer.split(b"\n", 1)
                text = line.decode("utf-8", "replace").strip()
                if text == "":
                    continue
                try:
                    request = json.loads(text)
                except Exception as exc:
                    answer = bootstrap.build_envelope(None, None, None, {
                        "code": "BLENDER_SCRIPT_ERROR",
                        "message": "the request line is not valid JSON: %s" % (bootstrap.error_text(exc),),
                    }, [], [])
                else:
                    if isinstance(request, dict) and request.get("action") == "shutdown":
                        connection.sendall((json.dumps({"kind": "bye", "pid": os.getpid()}) + "\n").encode("utf-8"))
                        return
                    self.requests += 1
                    self.last_action = request.get("action") if isinstance(request, dict) else None
                    job = {"request": request, "done": threading.Event()}
                    self.pending.put(job)
                    while not job["done"].wait(0.1):
                        if self.server is None:
                            return
                    answer = job["answer"]
                answer["kind"] = "result"
                connection.sendall((json.dumps(answer, ensure_ascii=False) + "\n").encode("utf-8"))

    # -- what the panel shows ----------------------------------------------

    def status(self):
        if self.server is None:
            return "off"
        return "attached" if self.connected else "listening on %s" % (self.socket_path,)


_BRIDGE = None


class DeepBlendBridgePreferences(bpy.types.AddonPreferences):
    """Where the user points the add-on at the package, because Blender copies add-ons alone."""

    bl_idname = __name__

    bootstrap_dir: bpy.props.StringProperty(  # type: ignore[valid-type]
        name="bootstrap.py directory",
        description="The provider package's python directory (…/provider-local/python)",
        default="",
        subtype="DIR_PATH",
    )

    def draw(self, context):
        layout = self.layout
        layout.prop(self, "bootstrap_dir")
        if BOOTSTRAP_PROBLEM is not None:
            layout.label(text=BOOTSTRAP_PROBLEM, icon="ERROR")


class DEEPBLEND_PT_bridge(bpy.types.Panel):
    """The panel, because an add-on a user cannot see is an add-on they will not trust."""

    bl_label = "DeepBlend Studio"
    bl_idname = "DEEPBLEND_PT_bridge"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "DeepBlend"

    def draw(self, context):
        layout = self.layout
        if BOOTSTRAP_PROBLEM is not None:
            layout.label(text="bootstrap.py not found", icon="ERROR")
            layout.label(text="Set it in this add-on's preferences")
            return
        if _BRIDGE is None:
            layout.label(text="Bridge is not running", icon="ERROR")
            return
        layout.label(text="Status: %s" % (_BRIDGE.status(),))
        layout.label(text="Socket: %s" % (os.path.basename(_BRIDGE.socket_path),))
        layout.label(text="Operations served: %d" % (_BRIDGE.requests,))
        if _BRIDGE.workspace:
            layout.label(text="Workspace: %s" % (os.path.basename(_BRIDGE.workspace),))
        if _BRIDGE.last_action is not None:
            layout.label(text="Last: %s" % (_BRIDGE.last_action,))
        if _BRIDGE.last_error is not None:
            layout.label(text="Last error: %s" % (_BRIDGE.last_error[:60],), icon="ERROR")


def register():
    global _BRIDGE
    workspace = os.environ.get("DEEPBLEND_BRIDGE_WORKSPACE", "")
    if workspace == "":
        # In a GUI the user has a file open, and if the product wrote it, it names the workspace.
        workspace = _Bridge.derive_workspace(getattr(bpy.data, "filepath", ""))
    socket_path = os.environ.get("DEEPBLEND_BRIDGE_SOCKET") or (
        os.path.join(workspace, WORKSPACE_SOCKET_RELATIVE)
        if isinstance(workspace, str) and workspace != ""
        else DEFAULT_SOCKET
    )
    _BRIDGE = _Bridge(socket_path, {"workspace": workspace})
    try:
        _BRIDGE.start()
    except Exception as exc:
        # A bridge that cannot listen must not stop Blender from starting: the user's session is more
        # important than this panel, and the panel says what went wrong.
        _BRIDGE.last_error = bootstrap.error_text(exc)
    bpy.utils.register_class(DeepBlendBridgePreferences)
    bpy.utils.register_class(DEEPBLEND_PT_bridge)


def unregister():
    global _BRIDGE
    bpy.utils.unregister_class(DEEPBLEND_PT_bridge)
    bpy.utils.unregister_class(DeepBlendBridgePreferences)
    if _BRIDGE is not None:
        _BRIDGE.stop()
    _BRIDGE = None


def main():
    """Headless entry point: serve until the process is asked to stop."""
    argv = sys.argv
    options = {}
    workspace = os.environ.get("DEEPBLEND_BRIDGE_WORKSPACE", "")
    if "--" in argv:
        tokens = argv[argv.index("--") + 1:]
        index = 0
        while index < len(tokens):
            if tokens[index] == "--socket" and index + 1 < len(tokens):
                options["socket"] = tokens[index + 1]
                index += 2
                continue
            if tokens[index] == "--workspace" and index + 1 < len(tokens):
                workspace = tokens[index + 1]
                index += 2
                continue
            index += 1
    if workspace == "":
        # WHAT THE OPEN FILE SAYS, when it says anything. An operator's explicit setting always wins;
        # this only fills a silence, and only from a path that follows the product's own layout.
        workspace = _Bridge.derive_workspace(getattr(bpy.data, "filepath", ""))
    # THE SOCKET FOLLOWS THE WORKSPACE, so two workspaces with a Blender each do not collide at all.
    # An explicit DEEPBLEND_BRIDGE_SOCKET still wins, exactly as an explicit workspace does.
    raw_workspace_socket = (
        os.path.join(workspace, WORKSPACE_SOCKET_RELATIVE)
        if isinstance(workspace, str) and workspace != ""
        else DEFAULT_SOCKET
    )
    socket_path = options.get("socket") or os.environ.get("DEEPBLEND_BRIDGE_SOCKET") or raw_workspace_socket

    if bootstrap is None:
        print(json.dumps({"kind": "error", "message": BOOTSTRAP_PROBLEM}), flush=True)
        return 2

    global _BRIDGE
    try:
        _BRIDGE = _Bridge(socket_path, {"proc": None, "workspace": workspace})
        _BRIDGE.start()
    except Exception as exc:
        # A REFUSAL IS A RESULT, NOT A TRACEBACK. The one thing that can go wrong here is a named,
        # actionable condition — another bridge on the same path — and a caller parsing stdout should
        # get a document it can read rather than a stack it has to scrape. The add-on path already
        # reports this in its panel; this is the same sentence for the headless one.
        print(json.dumps({"kind": "error", "message": bootstrap.error_text(exc)}), flush=True)
        return 2
    stop_event = threading.Event()
    previous_sigterm = None
    if threading.current_thread() is threading.main_thread() and hasattr(signal, "SIGTERM"):
        def _handle_sigterm(_signum, _frame):
            stop_event.set()
        previous_sigterm = signal.signal(signal.SIGTERM, _handle_sigterm)
    print(json.dumps(_BRIDGE._ready_payload()), flush=True)
    try:
        # Headless Blender has no UI timer loop. Pump on this main thread instead
        # of joining the socket worker, which would run bpy from the wrong thread.
        while not stop_event.is_set() and _BRIDGE.thread.is_alive():
            _BRIDGE._dispatch_pending(timeout=0.1)
    except KeyboardInterrupt:
        pass
    finally:
        _BRIDGE.stop()
        if previous_sigterm is not None:
            signal.signal(signal.SIGTERM, previous_sigterm)
    return 0


if __name__ == "__main__":
    sys.exit(main())
