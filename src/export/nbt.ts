// Minimal NBT (Named Binary Tag) writer/reader, big-endian Java edition format.

export enum T {
  End = 0,
  Byte = 1,
  Short = 2,
  Int = 3,
  Long = 4,
  Float = 5,
  Double = 6,
  ByteArray = 7,
  String = 8,
  List = 9,
  Compound = 10,
  IntArray = 11,
  LongArray = 12,
}

export type NbtValue =
  | { type: T.Byte | T.Short | T.Int | T.Float | T.Double; value: number }
  | { type: T.Long; value: bigint }
  | { type: T.String; value: string }
  | { type: T.ByteArray; value: Int8Array }
  | { type: T.IntArray; value: Int32Array }
  | { type: T.LongArray; value: BigInt64Array }
  | { type: T.List; elementType: T; value: NbtValue[] }
  | { type: T.Compound; value: Record<string, NbtValue> };

// Builders
export const byte = (v: number): NbtValue => ({ type: T.Byte, value: v });
export const short = (v: number): NbtValue => ({ type: T.Short, value: v });
export const int = (v: number): NbtValue => ({ type: T.Int, value: v });
export const long = (v: bigint | number): NbtValue => ({ type: T.Long, value: BigInt(v) });
export const float = (v: number): NbtValue => ({ type: T.Float, value: v });
export const double = (v: number): NbtValue => ({ type: T.Double, value: v });
export const str = (v: string): NbtValue => ({ type: T.String, value: v });
export const byteArray = (v: Int8Array): NbtValue => ({ type: T.ByteArray, value: v });
export const intArray = (v: Int32Array): NbtValue => ({ type: T.IntArray, value: v });
export const longArray = (v: BigInt64Array): NbtValue => ({ type: T.LongArray, value: v });
export const list = (elementType: T, value: NbtValue[]): NbtValue => ({ type: T.List, elementType, value });
export const compound = (value: Record<string, NbtValue>): NbtValue => ({ type: T.Compound, value });

/**
 * Java's DataOutput "modified UTF-8": NUL is two bytes and characters outside the BMP are
 * written as two 3-byte surrogates. Plain UTF-8 4-byte sequences make readUTF() throw.
 */
export function encodeModifiedUtf8(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c !== 0 && c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return Uint8Array.from(out);
}

export function decodeModifiedUtf8(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; ) {
    const a = b[i];
    if (a < 0x80) {
      s += String.fromCharCode(a);
      i += 1;
    } else if ((a & 0xe0) === 0xc0) {
      s += String.fromCharCode(((a & 0x1f) << 6) | (b[i + 1] & 0x3f));
      i += 2;
    } else {
      s += String.fromCharCode(((a & 0x0f) << 12) | ((b[i + 1] & 0x3f) << 6) | (b[i + 2] & 0x3f));
      i += 3;
    }
  }
  return s;
}

class Writer {
  private buf = new Uint8Array(1 << 16);
  private view = new DataView(this.buf.buffer);
  pos = 0;
  private ensure(n: number) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const nb = new Uint8Array(size);
    nb.set(this.buf);
    this.buf = nb;
    this.view = new DataView(nb.buffer);
  }
  u8(v: number) {
    this.ensure(1);
    this.view.setInt8(this.pos, v);
    this.pos += 1;
  }
  i16(v: number) {
    this.ensure(2);
    this.view.setInt16(this.pos, v);
    this.pos += 2;
  }
  u16(v: number) {
    this.ensure(2);
    this.view.setUint16(this.pos, v);
    this.pos += 2;
  }
  i32(v: number) {
    this.ensure(4);
    this.view.setInt32(this.pos, v);
    this.pos += 4;
  }
  i64(v: bigint) {
    this.ensure(8);
    this.view.setBigInt64(this.pos, BigInt.asIntN(64, v));
    this.pos += 8;
  }
  f32(v: number) {
    this.ensure(4);
    this.view.setFloat32(this.pos, v);
    this.pos += 4;
  }
  f64(v: number) {
    this.ensure(8);
    this.view.setFloat64(this.pos, v);
    this.pos += 8;
  }
  bytes(b: Uint8Array) {
    this.ensure(b.length);
    this.buf.set(b, this.pos);
    this.pos += b.length;
  }
  string(s: string) {
    const b = encodeModifiedUtf8(s);
    if (b.length > 0xffff) throw new Error('NBT string too long');
    this.u16(b.length);
    this.bytes(b);
  }
  result(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

function writePayload(w: Writer, v: NbtValue): void {
  switch (v.type) {
    case T.Byte:
      return w.u8(v.value);
    case T.Short:
      return w.i16(v.value);
    case T.Int:
      return w.i32(v.value);
    case T.Long:
      return w.i64(v.value);
    case T.Float:
      return w.f32(v.value);
    case T.Double:
      return w.f64(v.value);
    case T.String:
      return w.string(v.value);
    case T.ByteArray:
      w.i32(v.value.length);
      return w.bytes(new Uint8Array(v.value.buffer, v.value.byteOffset, v.value.length));
    case T.IntArray:
      w.i32(v.value.length);
      for (const x of v.value) w.i32(x);
      return;
    case T.LongArray:
      w.i32(v.value.length);
      for (const x of v.value) w.i64(x);
      return;
    case T.List:
      w.u8(v.elementType);
      w.i32(v.value.length);
      for (const e of v.value) writePayload(w, e);
      return;
    case T.Compound:
      for (const [name, child] of Object.entries(v.value)) {
        w.u8(child.type);
        w.string(name);
        writePayload(w, child);
      }
      w.u8(T.End);
      return;
  }
}

/** Serialize a root compound (uncompressed). */
export function writeNbt(root: NbtValue, rootName = ''): Uint8Array {
  const w = new Writer();
  w.u8(root.type);
  w.string(rootName);
  writePayload(w, root);
  return w.result();
}

// ---- Reader (used for tests and project import) --------------------------------------------

class Reader {
  pos = 0;
  private view: DataView;
  constructor(private buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  u8() {
    return this.view.getInt8(this.pos++);
  }
  i16() {
    const v = this.view.getInt16(this.pos);
    this.pos += 2;
    return v;
  }
  u16() {
    const v = this.view.getUint16(this.pos);
    this.pos += 2;
    return v;
  }
  i32() {
    const v = this.view.getInt32(this.pos);
    this.pos += 4;
    return v;
  }
  i64() {
    const v = this.view.getBigInt64(this.pos);
    this.pos += 8;
    return v;
  }
  string() {
    const n = this.u16();
    const s = decodeModifiedUtf8(this.buf.subarray(this.pos, this.pos + n));
    this.pos += n;
    return s;
  }
  payload(type: T): NbtValue {
    switch (type) {
      case T.Byte:
        return byte(this.u8());
      case T.Short:
        return short(this.i16());
      case T.Int:
        return int(this.i32());
      case T.Long:
        return long(this.i64());
      case T.Float: {
        const v = this.view.getFloat32(this.pos);
        this.pos += 4;
        return float(v);
      }
      case T.Double: {
        const v = this.view.getFloat64(this.pos);
        this.pos += 8;
        return double(v);
      }
      case T.String:
        return str(this.string());
      case T.ByteArray: {
        const n = this.i32();
        const a = new Int8Array(this.buf.slice(this.pos, this.pos + n).buffer);
        this.pos += n;
        return byteArray(a);
      }
      case T.IntArray: {
        const n = this.i32();
        const a = new Int32Array(n);
        for (let i = 0; i < n; i++) a[i] = this.i32();
        return intArray(a);
      }
      case T.LongArray: {
        const n = this.i32();
        const a = new BigInt64Array(n);
        for (let i = 0; i < n; i++) a[i] = this.i64();
        return longArray(a);
      }
      case T.List: {
        const et = this.u8() as T;
        const n = this.i32();
        const items: NbtValue[] = [];
        for (let i = 0; i < n; i++) items.push(this.payload(et));
        return list(et, items);
      }
      case T.Compound: {
        const out: Record<string, NbtValue> = {};
        for (;;) {
          const t = this.u8() as T;
          if (t === T.End) break;
          const name = this.string();
          out[name] = this.payload(t);
        }
        return compound(out);
      }
      default:
        throw new Error(`Bad NBT tag type ${type}`);
    }
  }
}

export function readNbt(data: Uint8Array): { name: string; value: NbtValue } {
  const r = new Reader(data);
  const type = r.u8() as T;
  const name = r.string();
  return { name, value: r.payload(type) };
}

/** Convert NBT to plain JS for easy inspection (bigint for longs). */
export function toPlain(v: NbtValue): unknown {
  switch (v.type) {
    case T.List:
      return v.value.map(toPlain);
    case T.Compound:
      return Object.fromEntries(Object.entries(v.value).map(([k, c]) => [k, toPlain(c)]));
    default:
      return v.value;
  }
}
