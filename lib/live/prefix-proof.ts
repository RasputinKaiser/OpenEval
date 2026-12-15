import { createHash } from "node:crypto";
import { Worker, isMainThread } from "node:worker_threads";
import { availableParallelism } from "node:os";
import fs from "node:fs";

// Checkpoint-only digest, independent of archive SHA-256 provenance. Fixed
// boundaries let workers verify every byte in parallel, including rewrites
// far from the head and tail. Only the final partial block is resumed.
const block = 4 * 1024 ** 2;
const tag = "blocks-v1:";
const sha = () => createHash("sha256");
export function blockProof(completed?: Buffer) {
  const root = sha();
  if (completed) root.update(completed);
  let leaf = sha(),
    used = 0;
  return {
    update(bytes: Buffer) {
      for (let i = 0; i < bytes.length;) {
        const n = Math.min(block - used, bytes.length - i);
        leaf.update(bytes.subarray(i, i + n));
        used += n;
        i += n;
        if (used === block) {
          root.update(leaf.digest());
          leaf = sha();
          used = 0;
        }
      }
    },
    value() {
      const copy = root.copy();
      if (used) copy.update(leaf.copy().digest());
      return tag + copy.digest("hex");
    },
  };
}

// Only disposable/background parsers can enter this path. Use independent
// descriptors with positioned reads and a small fixed buffer per worker.
function completeBlocks(file: string, fd: number, count: number) {
  if (isMainThread || count < 64 || count > 16384) return;
  const { dev, ino } = fs.fstatSync(fd, { bigint: true });
  const lanes = Math.min(3, availableParallelism() - 1);
  if (lanes < 2) return;
  const flags = new Int32Array(new SharedArrayBuffer(lanes * 4));
  const out = new SharedArrayBuffer(count * 32);
  const workers: Worker[] = [];
  try {
    for (let lane = 0; lane < lanes; lane++) {
      const worker = new Worker(
        `
        const {file,dev,ino,block,count,flags,out,lane,lanes}=require("node:worker_threads").workerData;
        const {readSync,openSync,closeSync,fstatSync}=require("node:fs"),{createHash}=require("node:crypto");
        const buf=Buffer.allocUnsafe(1024*1024),result=Buffer.from(out);
        let done=-1,fd;
        try{
          fd=openSync(file,"r");
          const st=fstatSync(fd,{bigint:true});
          if(st.dev!==dev||st.ino!==ino)throw Error("rotated file");
          for(let i=lane;i<count;i+=lanes){
            const hash=createHash("sha256");
            for(let n=0;n<block;){
              const len=readSync(fd,buf,0,Math.min(buf.length,block-n),i*block+n);
              if(!len)throw Error("short read");
              hash.update(buf.subarray(0,len));n+=len;
            }
            hash.digest().copy(result,i*32);
          }
          done=1;
        }finally{if(fd!==undefined)closeSync(fd);Atomics.store(flags,lane,done);Atomics.notify(flags,lane);}
      `,
        {
          eval: true,
          execArgv: [],
          workerData: { file, dev, ino, block, count, flags, out, lane, lanes },
        },
      );
      worker.on("error", () => {});
      workers.push(worker);
    }
    for (let i = 0; i < lanes; i++) {
      Atomics.wait(flags, i, 0, 5000);
      if (Atomics.load(flags, i) !== 1) return;
    }
    return Buffer.from(out);
  } catch {
    return;
  } finally {
    for (const worker of workers) void worker.terminate();
  }
}

export function verifiedPrefix(file: string, length: number, expected: string) {
  const fd = fs.openSync(file, "r");
  try {
    const legacy = !expected.startsWith(tag) ? sha() : undefined;
    const count = Math.floor(length / block);
    const completed = legacy ? undefined : completeBlocks(file, fd, count);
    const proof = blockProof(completed);
    const buf = Buffer.allocUnsafe(Math.min(length, 1024 ** 2));
    for (let i = completed ? count * block : 0; i < length;) {
      const n = fs.readSync(fd, buf, 0, Math.min(buf.length, length - i), i);
      if (!n) return;
      const chunk = buf.subarray(0, n);
      proof.update(chunk);
      legacy?.update(chunk);
      i += n;
    }
    if ((legacy?.digest("hex") ?? proof.value()) !== expected) return;
    if (
      !length ||
      fs.readSync(fd, buf, 0, 1, length - 1) !== 1 ||
      buf[0] !== 10
    )
      return;
    return proof;
  } finally {
    fs.closeSync(fd);
  }
}
