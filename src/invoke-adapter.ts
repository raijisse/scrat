/**
 * Invoke adapter — allows components to call invoke() regardless of whether
 * they're running in Tauri (desktop) or as a web app.
 *
 * The entry point (main.tsx or web-main.tsx) sets the implementation.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InvokeFn = (cmd: string, args?: Record<string, any>) => Promise<any>;

let _invoke: InvokeFn;

export function setInvokeImpl(impl: InvokeFn) {
  _invoke = impl;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function invoke<T>(cmd: string, args?: Record<string, any>): Promise<T> {
  if (!_invoke) throw new Error("invoke not initialized — call setInvokeImpl() in your entry point");
  return _invoke(cmd, args) as Promise<T>;
}
