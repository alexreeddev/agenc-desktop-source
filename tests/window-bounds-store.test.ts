import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  WindowBoundsStore,
  boundsWithinDisplays,
} from "../src/main/windowBoundsStore.js";

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

async function tempFile(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "agenc-window-bounds-"));
  dirs.push(dir);
  return join(dir, name);
}

const DISPLAY = { x: 0, y: 0, width: 1920, height: 1040 };
const FULL_HD_LAPTOP = {
  x: 100,
  y: 50,
  width: 1400,
  height: 900,
  maximized: false,
};

describe("window bounds store", () => {
  it("round-trips saved geometry", async () => {
    const file = await tempFile("window-bounds.json");
    const store = new WindowBoundsStore(file);
    await store.save(FULL_HD_LAPTOP);
    await expect(store.load()).resolves.toEqual(FULL_HD_LAPTOP);
  });

  it("rounds fractional scaling coordinates instead of dropping them", async () => {
    const file = await tempFile("window-bounds.json");
    const store = new WindowBoundsStore(file);
    await store.save({ x: 12.75, y: -8.25, width: 1024.5, height: 768.25, maximized: true });
    await expect(store.load()).resolves.toEqual({
      x: 13,
      y: -8,
      width: 1025,
      height: 768,
      maximized: true,
    });
  });

  it("returns null for a missing file without warnings", async () => {
    const file = await tempFile("absent.json");
    const warnings: string[] = [];
    const store = new WindowBoundsStore(file, { warn: message => warnings.push(message) });
    await expect(store.load()).resolves.toBeNull();
    expect(warnings).toEqual([]);
  });

  it("returns null for corrupt or invalid saved geometry", async () => {
    const file = await tempFile("window-bounds.json");
    await writeFile(file, "{not json");
    const store = new WindowBoundsStore(file, { warn: () => {} });
    await expect(store.load()).resolves.toBeNull();

    await writeFile(file, JSON.stringify({ x: 0, y: 0, width: -5, height: 100, maximized: false }));
    await expect(store.load()).resolves.toBeNull();

    await writeFile(file, JSON.stringify({ x: 0, y: 0, width: 100, height: 100 }));
    await expect(store.load()).resolves.toBeNull();
  });

  it("keeps write failures non-fatal", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agenc-window-bounds-"));
    dirs.push(dir);
    // A regular file where a directory would be needed makes every write fail.
    const blocker = join(dir, "blocker");
    await writeFile(blocker, "not a directory");
    const store = new WindowBoundsStore(join(blocker, "nested", "window-bounds.json"), {
      warn: () => {},
    });
    await expect(store.save(FULL_HD_LAPTOP)).resolves.toBeUndefined();
  });
});

describe("boundsWithinDisplays", () => {
  it("accepts geometry visible on a connected display", () => {
    expect(boundsWithinDisplays(FULL_HD_LAPTOP, [DISPLAY])).toBe(true);
    // Overhanging mostly off-screen but with the title bar strip reachable.
    expect(
      boundsWithinDisplays({ x: 1700, y: 500, width: 1400, height: 900, maximized: false }, [DISPLAY]),
    ).toBe(true);
  });

  it("rejects a place stranded off a disconnected monitor", () => {
    expect(
      boundsWithinDisplays({ x: 4000, y: 2000, width: 1400, height: 900, maximized: false }, [DISPLAY]),
    ).toBe(false);
  });

  it("rejects geometry with only a sliver on screen", () => {
    expect(
      boundsWithinDisplays({ x: 1880, y: 0, width: 1400, height: 900, maximized: false }, [DISPLAY]),
    ).toBe(false);
  });
});
