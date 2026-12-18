const net = require("node:net");

// Only the fixed lease protocol crosses this socket. Never send content or IDs.
function acquire(timeout, connect = net.createConnection) {
  return new Promise((resolve, reject) => {
    const socket = connect("/run/pug-translation/lease.sock");
    let response = "";
    function fail() {
      socket.destroy();
      reject(new Error("Translation unavailable"));
    }
    socket.setTimeout(timeout, fail);
    socket.on("error", fail);
    socket.once("close", () => reject(new Error("Lease closed")));
    socket.on("data", data => {
      response += data.toString("ascii");
      if (response.length > 16) return fail();
      if (!response.includes("\n")) return;
      if (response !== "ready\n") return fail();
      socket.setTimeout(0);
      resolve(completed => socket.end(completed ? "done\n" : "abort\n"));
    });
    socket.write("acquire\n");
  });
}

module.exports = { acquire };
