import { describe, test, expect, beforeEach } from "bun:test";
import { evidenceImages, evidenceUrl, loadEvidenceImages } from "../core/evidence";
import { parseBackgroundImageListing } from "../utils/parseBackgroundImageListing";
import { state } from "../core/state";
import vanilla from "../constants/evidence";

const respond = (body: string, ok = true) => Promise.resolve(new Response(body, { status: ok ? 200 : 404 }));

beforeEach(() => {
  state.server.assetHost = "https://assets.example/base/";
  evidenceImages.names = [...vanilla];
  evidenceImages.loading = false;
  evidenceImages.loaded = false;
});

describe("loadEvidenceImages", () => {
  test("merges evidence.json, the folder listing and the vanilla list without duplicates", async () => {
    const urls: string[] = [];
    await loadEvidenceImages((url) => {
      urls.push(url);
      if (url.endsWith("evidence.json")) return respond(JSON.stringify(["zeta.png", "1.PNG", 7]));
      return respond(
        '<a href="../">../</a><a href="1.png">1.png</a><a href="a%20fedora.webp">a fedora.webp</a>' +
          '<a href="notes.txt">notes</a><a href="sub/">sub/</a>',
      );
    });
    expect(urls).toEqual(["https://assets.example/base/evidence.json", "https://assets.example/base/evidence/"]);
    expect(evidenceImages.names).toContain("zeta.png");
    // The server's first spelling wins; one entry per file name.
    expect(evidenceImages.names.filter((n) => n.toLowerCase() === "1.png")).toEqual(["1.PNG"]);
    expect(evidenceImages.names).toContain("a fedora.webp");
    expect(evidenceImages.names).not.toContain("notes.txt");
    expect(evidenceImages.names).not.toContain("sub");
    expect(evidenceImages.names.length).toBeGreaterThanOrEqual(vanilla.length);
    expect(evidenceImages.loading).toBe(false);
    expect(evidenceImages.loaded).toBe(true);
  });

  test("reads the evidence folder listing when evidence.json is missing", async () => {
    await loadEvidenceImages((url) =>
      url.endsWith("evidence.json")
        ? respond("", false)
        : respond('<a href="aaaffidavit.webp">aaaffidavit.webp</a><a href="tmoskey.png">tmoskey.png</a>'),
    );
    expect(evidenceImages.names).toContain("aaaffidavit.webp");
    expect(evidenceImages.names).toContain("tmoskey.png");
    expect(evidenceImages.loaded).toBe(true);
  });

  test("falls back to the vanilla list when the host has neither source", async () => {
    await loadEvidenceImages(() => respond("", false));
    expect(evidenceImages.names).toHaveLength(new Set(vanilla.map((n) => n.toLowerCase())).size);
    expect(evidenceImages.loading).toBe(false);
    expect(evidenceImages.loaded).toBe(true);
  });
});

describe("parseBackgroundImageListing evidence folders", () => {
  test("keeps the image files from a flat autoindex and skips the rest", () => {
    const html =
      '<a href="../">../</a><a href="1.png">1.png</a><a href="a%20fedora.webp">a fedora.webp</a>' +
      '<a href="Skrapegropen%20client%20README.txt">README</a><a href="?C=N;O=D">sort</a>';
    expect(parseBackgroundImageListing(html)).toEqual(["1.png", "a fedora.webp"]);
  });
});

test("evidenceUrl lowercases and encodes the file name on the asset host", () => {
  expect(evidenceUrl("AA.png")).toBe("https://assets.example/base/evidence/aa.png");
  expect(evidenceUrl("a fedora.webp")).toBe("https://assets.example/base/evidence/a%20fedora.webp");
});
