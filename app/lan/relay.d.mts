import type { IncomingMessage, ServerResponse } from 'node:http';
export function lanAddresses(): { address: string; name: string }[];
export function createLanRelay(opts: { port: () => number }): (req: IncomingMessage, res: ServerResponse, next?: () => void) => void;
