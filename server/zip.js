// Docina – einfacher ZIP-Schreiber (ohne Kompression, PDFs sind bereits komprimiert)
import fs from 'node:fs';
import zlib from 'node:zlib';

function dosTime(ms) {
  const d = new Date(ms || Date.now());
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

// entries: [{ name: 'Ordner/Datei.pdf', file: '/pfad', mtime }]
export async function writeZip(target, entries) {
  const out = fs.createWriteStream(target);
  let offset = 0;
  const central = [];
  const write = (buf) => new Promise((res, rej) => {
    offset += buf.length;
    if (!out.write(buf)) out.once('drain', res); else res();
    out.once('error', rej);
  });
  for (const e of entries) {
    const name = Buffer.from(e.name.replace(/^\/+/, ''), 'utf8');
    const { time, date } = dosTime(e.mtime);
    const start = offset;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0808, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(0, 14); lh.writeUInt32LE(0, 18); lh.writeUInt32LE(0, 22);
    lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    await write(lh); await write(name);
    let crc = 0, size = 0;
    for await (const chunk of fs.createReadStream(e.file)) {
      crc = zlib.crc32(chunk, crc);
      size += chunk.length;
      await write(chunk);
    }
    if (offset > 0xfffffff0) throw new Error('Die Auswahl ist größer als 4 GB – bitte in einen Ordner exportieren statt als ZIP.');
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(crc >>> 0, 4); dd.writeUInt32LE(size, 8); dd.writeUInt32LE(size, 12);
    await write(dd);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(0x0314, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0808, 8); ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(size, 20); ch.writeUInt32LE(size, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE((0o100644 << 16) >>> 0, 38); ch.writeUInt32LE(start, 42);
    central.push(Buffer.concat([ch, name]));
  }
  const cdStart = offset;
  let cdSize = 0;
  for (const c of central) { cdSize += c.length; await write(c); }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(cdStart, 16); end.writeUInt16LE(0, 20);
  await write(end);
  await new Promise((res) => out.end(res));
}
