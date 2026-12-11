import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Window geometry persisted across launches: size, place and maximized flag. */
export interface SavedWindowBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly maximized: boolean;
}

/** Rectangle of a display's usable area, matching Electron's workArea shape. */
export interface DisplayArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const MIN_VISIBLE_WIDTH = 100;
const MIN_VISIBLE_HEIGHT = 50;

export function isSavedWindowBounds(value: unknown): value is SavedWindowBounds {
  if (value === null || typeof value !== "object") return false;
  const bounds = value as Record<string, unknown>;
  return (
    ["x", "y", "width", "height"].every(
      key => Number.isInteger(bounds[key]) && Number.isFinite(bounds[key]),
    ) &&
    (bounds.width as number) > 0 &&
    (bounds.height as number) > 0 &&
    typeof bounds.maximized === "boolean"
  );
}

/**
 * A saved place is worth restoring only if enough of the window stays on a
 * currently connected display: with the title bar strip reachable the user
 * can still drag the window back into view.
 */
export function boundsWithinDisplays(
  bounds: SavedWindowBounds,
  displays: readonly DisplayArea[],
): boolean {
  return displays.some(display => {
    const left = Math.max(bounds.x, display.x);
    const top = Math.max(bounds.y, display.y);
    const right = Math.min(bounds.x + bounds.width, display.x + display.width);
    const bottom = Math.min(bounds.y + bounds.height, display.y + display.height);
    return right - left >= MIN_VISIBLE_WIDTH && bottom - top >= MIN_VISIBLE_HEIGHT;
  });
}

/** Persists the main window's normal bounds so the next launch reopens in place. */
export class WindowBoundsStore {
  #operation: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly log: Pick<Console, "warn"> = console,
  ) {}

  async load(): Promise<SavedWindowBounds | null> {
    try {
      const value: unknown = JSON.parse(await readFile(this.file, "utf8"));
      if (isSavedWindowBounds(value)) return value;
      this.log.warn("The saved window bounds are invalid; using defaults");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        this.log.warn(
          `Could not read the saved window bounds: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return null;
  }

  save(raw: SavedWindowBounds): Promise<void> {
    // Fractional bounds arrive on Windows display scaling; rounding here
    // keeps the saved file whole-pixel and loadable again.
    const bounds: SavedWindowBounds = {
      x: Math.round(raw.x),
      y: Math.round(raw.y),
      width: Math.max(1, Math.round(raw.width)),
      height: Math.max(1, Math.round(raw.height)),
      maximized: raw.maximized,
    };
    if (!isSavedWindowBounds(bounds)) return Promise.resolve();
    const operation = this.#operation.then(async () => {
      const temporary = `${this.file}.${process.pid}.tmp`;
      try {
        await mkdir(dirname(this.file), { recursive: true });
        await writeFile(temporary, `${JSON.stringify(bounds)}\n`, { mode: 0o600 });
        await rename(temporary, this.file);
      } catch (error) {
        this.log.warn(
          `Could not save the window bounds: ${error instanceof Error ? error.message : String(error)}`,
        );
        await rm(temporary, { force: true }).catch(() => undefined);
      }
    });
    this.#operation = operation.catch(() => undefined);
    return operation;
  }
}
