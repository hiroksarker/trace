export function buildShop(options: {
  call: (method: string, path: string, body?: unknown) => Promise<any>;
  key: string;
  me: string;
  say?: (part: string) => void;
}): Promise<void>;
