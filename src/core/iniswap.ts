import { parseIniswapList } from "../utils/parseIniswapList";
import { state } from "./state";

type Fetch = (url: string) => Promise<Response>;

/**
 * The server-curated iniswap list: a plain text file at the root of the asset
 * host (`/base/iniswap.txt`), one character folder name per line.
 */
export async function fetchIniswapList(fetchFn: Fetch = fetch): Promise<string[]> {
  const url = `${state.server.assetHost}iniswap.txt`;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return parseIniswapList(await res.text());
}
