export function calculate(source: string) {
  const input = source.replace(/\s+/g, "");
  if (!input || input.length > 256 || /[^0-9+*/().-]/.test(input)) return null;
  let i = 0;
  function atom(): number {
    const token = input[i];
    if (token === "-" || token === "+") {
      i++;
      return atom() * (token === "-" ? -1 : 1);
    }
    if (token === "(") {
      i++;
      const value = sum();
      if (input[i++] !== ")") return NaN;
      return value;
    }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(input.slice(i));
    if (!number) return NaN;
    i += number[0].length;
    return Number(number[0]);
  }
  function product() {
    let x = atom();
    while (input[i] === "*" || input[i] === "/") {
      const op = input[i++],
        y = atom();
      x = op === "*" ? x * y : x / y;
    }
    return x;
  }
  function sum() {
    let x = product();
    while (input[i] === "+" || input[i] === "-") {
      const op = input[i++],
        y = product();
      x = op === "+" ? x + y : x - y;
    }
    return x;
  }
  const result = sum();
  return i === input.length && Number.isFinite(result) ? result : null;
}
export function decodeBytes(input: string, base: 2 | 16) {
  const raw = input.replace(/\s/g, ""),
    width = base === 2 ? 8 : 2;
  if (!raw || raw.length % width || !(base === 2 ? /^[01]+$/ : /^[a-f\d]+$/i).test(raw)) return "Enter complete bytes";
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from({ length: raw.length / width }, (_, i) => parseInt(raw.slice(i * width, (i + 1) * width), base)),
    );
  } catch {
    return "Invalid UTF-8";
  }
}
