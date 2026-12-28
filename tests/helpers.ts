import { mkdtempSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const FAKE_KEY = "clave-de-prueba-0123456789-WXYZ";
export const tempDir = (): string => mkdtempSync(join(tmpdir(), "fosforo-"));

export interface FakeApi {
  url: string;
  calls: number;
  close: () => Promise<void>;
}

/** API simulada: habla el mismo protocolo que la real, en este ordenador. */
export async function fakeApi(respond: (res: ServerResponse, call: number) => void): Promise<FakeApi> {
  const api: FakeApi = { url: "", calls: 0, close: async () => {} };
  const server: Server = createServer((req, res) => {
    req.resume();
    req.on("end", () => respond(res, ++api.calls));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  api.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  api.close = () => new Promise((ok) => {
    server.closeAllConnections();
    server.close(() => ok());
  });
  return api;
}

export function reply(res: ServerResponse, content: string): void {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "fake", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }] }));
}
