const { Server } = require('socket.io');

// In-memory store for online users per province
let provinceViewers = {}; // Changed to let if you plan to reassign; if not, const is fine.
const mbuViewers = [];

// Who is viewing, told to the people viewing the same thing, once for the
// joins and leaves of the same moment. It went to every open screen in
// E-Universe, with everyone's name and photo, each time anyone opened or left
// a province: 200 people moving about is 200 messages per click.
const COALESCE_MS = 1000;
const waiting = new Map(); // room -> timer
function tellRoom(io, room, event, listOf) {
  if (waiting.has(room)) return;
  const timer = setTimeout(() => {
    waiting.delete(room);
    io.to(room).emit(event, listOf());
  }, COALESCE_MS);
  timer.unref?.();
  waiting.set(room, timer);
}
const provinceRoom = (province) => `viewers:province:${province}`;

// Generic manager for array-based viewer lists
function createViewerManager(viewersArray, viewersEventName, socketUserKey, logPrefix) {
  const room = `viewers:${logPrefix}`;
  const join = (socket, io, { user }) => {
    if (!user || typeof user.username !== 'string') {
      // console.error(`[Socket ${socket.id}] join${logPrefix}: Invalid user object or username missing. User:`, user);
      return;
    }
    socket[socketUserKey] = { ...user }; // Store a copy

    // Filter out the old version of the user, then add the new one
    const otherViewers = viewersArray.filter(u => u.username !== socket[socketUserKey].username);
    viewersArray.length = 0; // Clear current array
    viewersArray.push(...otherViewers, socket[socketUserKey]); // Add others back, then the current user

    socket.join(room);
    tellRoom(io, room, viewersEventName, () => viewersArray);
    // console.log(`[Socket ${socket.id}] User ${socket[socketUserKey].username} joined ${logPrefix}. Viewers:`, viewersArray.map(u => u.username).join(', ') || 'empty');
  };

  const leave = (socket, io, reason = "unknown") => {
    if (socket[socketUserKey] && typeof socket[socketUserKey].username === 'string') {
      const usernameToRemove = socket[socketUserKey].username;
      // console.log(`[Socket ${socket.id}] leave${logPrefix} (reason: ${reason}): Attempting to remove user: ${usernameToRemove}`);
      const initialLength = viewersArray.length;
      const updatedViewers = viewersArray.filter(u => u.username !== usernameToRemove);

      if (updatedViewers.length < initialLength) {
        viewersArray.length = 0;
        viewersArray.push(...updatedViewers);
      }
      socket.leave(room);
      tellRoom(io, room, viewersEventName, () => viewersArray);
      // console.log(`[Socket ${socket.id}] leave${logPrefix}: ${viewersEventName} AFTER removal attempt:`, viewersArray.map(u => u.username).join(', ') || 'empty');
      socket[socketUserKey] = null; // Clear the user from socket instance for this room
    }
  };
  return { join, leave };
}

function setupSocket(server, allowedOrigins) { // the origins, as a list or a check (config/cors.js originCheck)
  const io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
  });

  const tellProvince = (province) => tellRoom(io, provinceRoom(province), "provinceViewers", () => ({ [province]: provinceViewers[province] || [] }));
  const mbuManager = createViewerManager(mbuViewers, "mbuViewers", "mbuUser", "MBU");

  io.on("connection", (socket) => {
    // console.log(`[Socket ${socket.id}] connected.`);

    socket.on("joinProvince", ({ province, user }) => {
      if (!province || !user || !user.username) {
        // console.error(`[Socket ${socket.id}] joinProvince: Invalid province or user object received. Province: ${province}, User:`, user);
        return;
      }
      // One province at a time: opening another leaves the last.
      if (socket.province && socket.province !== province) leaveProvince();
      socket.province = province;
      socket.user = { ...user }; // Store a copy

      if (!provinceViewers[province]) provinceViewers[province] = [];
      // Only remove previous entries with the same userId
      provinceViewers[province] = provinceViewers[province].filter(
        (u) => u.username !== socket.user.username
      );
      provinceViewers[province].push(socket.user);
      socket.join(provinceRoom(province));
      tellProvince(province);
      // console.log(
      //   `[Socket ${socket.id}] User ${socket.user.username} joined province ${province}. Current viewers for ${province}:`,
      //   provinceViewers[province].map(u => u.username).join(', ')
      // );
    });

    socket.on("joinMbu", (payload) => mbuManager.join(socket, io, payload));

    function leaveProvince(reason = "unknown") {
      const { province, user } = socket;
      if (province && user && user.username && provinceViewers[province]) { // Added user.username check
        const usernameToRemove = user.username;
        // console.log(`[Socket ${socket.id}] leaveProvince (reason: ${reason}): Attempting to remove ${usernameToRemove} from ${province}.`);
        // console.log(`[Socket ${socket.id}] provinceViewers['${province}'] BEFORE removal:`, (provinceViewers[province] || []).map(u => u.username).join(', ') || 'empty');

        const initialLength = provinceViewers[province].length;
        provinceViewers[province] = provinceViewers[province].filter(
          (u) => u.username !== usernameToRemove
        );

        if (provinceViewers[province].length < initialLength) {
            // console.log(`[Socket ${socket.id}] Successfully removed ${usernameToRemove} from province ${province}.`);
        } else {
            // console.log(`[Socket ${socket.id}] Did NOT find user ${usernameToRemove} in province ${province}. socket.user was:`, user);
        }
        socket.leave(provinceRoom(province));
        tellProvince(province);
        // console.log(
        //   `[Socket ${socket.id}] leaveProvince: User ${usernameToRemove} left province ${province}. Viewers for ${province}:`,
        //   (provinceViewers[province] || []).map(u => u.username).join(', ') || 'empty'
        // );
      }
    }

    socket.on("leaveProvince", () => leaveProvince("event"));
    socket.on("leaveMbu", () => mbuManager.leave(socket, io, "event"));

    socket.on("disconnect", () => {
      // console.log(`[Socket ${socket.id}] disconnected.`);
      leaveProvince("disconnect");
      mbuManager.leave(socket, io, "disconnect");
    });
  });
  // The NAS bridge monitor pushes availability changes through it.
  return io;
}

module.exports = { setupSocket }; // Export setupSocket
