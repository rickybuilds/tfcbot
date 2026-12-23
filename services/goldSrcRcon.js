"use strict";
const Rcon = require("rcon");

// node-rcon only understands complete connectionless packets. Assemble bytes
// before it decodes text, since a name can straddle the fragment boundary.
class GoldSrcRcon extends Rcon {
  fragments = new Map();

  _udpSocketOnData(data) {
    const invalid = () => this.emit("error", new Error("Malformed GoldSrc RCON packet"));
    if (data.length < 4) return invalid();
    if (data.readInt32LE(0) !== -2) return super._udpSocketOnData(data);
    if (data.length <= 9) return invalid();

    const sequence = data.readUInt32LE(4);
    const index = data[8] >> 4;
    const count = data[8] & 15;
    if (index >= count) return invalid();
    let parts = this.fragments.get(sequence);
    if (!parts) {
      if (this.fragments.size >= 16) return invalid();
      parts = Array(count).fill(null);
      this.fragments.set(sequence, parts);
    }
    if (parts.length !== count) return invalid();
    const bytes = data.subarray(9);
    if (parts[index] && !parts[index].equals(bytes)) return invalid();
    parts[index] = bytes;
    if (parts.includes(null)) return;

    this.fragments.delete(sequence);
    const packet = Buffer.concat(parts);
    if (packet.length < 5 || packet.readInt32LE(0) !== -1) return invalid();
    super._udpSocketOnData(packet);
  }
}

module.exports = GoldSrcRcon;
