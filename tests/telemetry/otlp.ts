function fields(payload: Buffer): Map<number, Array<Buffer>> {
  const result = new Map<number, Array<Buffer>>();
  let offset = 0;
  function varint() {
    let value = 0;
    for (let shift = 0; shift < 70; shift += 7) {
      const byte = payload.readUInt8(offset++);
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) {
        return value;
      }
    }
    throw new Error('Invalid Protobuf varint');
  }
  while (offset < payload.length) {
    const tag = varint();
    const number = Math.floor(tag / 8);
    const wireType = tag % 8;
    if (wireType === 0) {
      varint();
      continue;
    }
    const size =
      wireType === 1 ? 8 : wireType === 2 ? varint() : wireType === 5 ? 4 : -1;
    if (size < 0 || offset + size > payload.length) {
      throw new Error('Invalid Protobuf field');
    }
    const value = payload.subarray(offset, offset + size);
    offset += size;
    const values = result.get(number) ?? [];
    values.push(value);
    result.set(number, values);
  }
  return result;
}

function messages(payload: Buffer, ...path: Array<number>): Array<Buffer> {
  return path.reduce<Array<Buffer>>(
    (parents, field) =>
      parents.flatMap((parent) => fields(parent).get(field) ?? []),
    [payload],
  );
}

function attributes(values: Array<Buffer>) {
  return new Map(
    values.map((value) => [
      messages(value, 1)[0]?.toString(),
      messages(value, 2, 1)[0]?.toString(),
    ]),
  );
}

export function decodeSpans(payload: Buffer) {
  return messages(payload, 1, 2, 2).map((span) => {
    const data = fields(span);
    return {
      traceId: data.get(1)?.[0]?.toString('hex'),
      spanId: data.get(2)?.[0]?.toString('hex'),
      parentSpanId: data.get(4)?.[0]?.toString('hex') || undefined,
      name: data.get(5)?.[0]?.toString(),
      attributes: attributes(data.get(9) ?? []),
    };
  });
}

export function decodeTokenTotals(payload: Buffer) {
  return messages(payload, 1, 2, 2)
    .filter(
      (metric) => messages(metric, 1)[0]?.toString() === 'agent.model.tokens',
    )
    .flatMap((metric) => messages(metric, 7, 1))
    .map((point) => {
      const data = fields(point);
      return {
        attributes: attributes(data.get(7) ?? []),
        value:
          data.get(4)?.[0]?.readDoubleLE() ??
          Number(data.get(6)?.[0]?.readBigInt64LE()),
      };
    });
}
