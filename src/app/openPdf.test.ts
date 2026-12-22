import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadPdf } from "../services/pdf";
import { openPdf } from "./openPdf";
import { cancelPasswordPrompt, submitPasswordPrompt } from "./pdfPasswordPromptActions";
import { getPasswordPrompt } from "./pdfPasswordPromptStore";

vi.mock("../services/pdf", () => ({ loadPdf: vi.fn() }));
vi.mock("./PdfPasswordDialog", () => ({ default: () => null }));

const source = new Uint8Array([1]);
const loaded = {} as Awaited<ReturnType<typeof loadPdf>>;
type Ask = NonNullable<Parameters<typeof loadPdf>[1]>;

/** Stands in for PDF.js: `run` drives the password rounds of one opening. */
function fakeLoad(run: (ask: Ask, signal: AbortSignal) => Promise<void>) {
  vi.mocked(loadPdf).mockImplementation(async (_, ask, signal) => {
    await run(ask!, signal!);
    return loaded;
  });
}

const promptShown = () => vi.waitFor(() => expect(getPasswordPrompt()).not.toBeNull());

beforeEach(() => {
  vi.mocked(loadPdf).mockReset();
});

describe("openPdf", () => {
  it("does not start loading when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(openPdf(source, "plan.pdf", controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(loadPdf).not.toHaveBeenCalled();
  });

  it("asks again after a wrong password and closes the prompt once open", async () => {
    const answers: (string | null)[] = [];
    fakeLoad(async (ask) => {
      answers.push(await ask(false));
      answers.push(await ask(true));
    });
    const opening = openPdf(source, "plan.pdf", new AbortController().signal);

    await promptShown();
    expect(getPasswordPrompt()!.request).toMatchObject({
      name: "plan.pdf",
      incorrect: false,
      round: 1,
    });
    submitPasswordPrompt("wrong");
    await vi.waitFor(() =>
      expect(getPasswordPrompt()!.request).toMatchObject({ incorrect: true, round: 2 }),
    );
    submitPasswordPrompt("right");

    await expect(opening).resolves.toBe(loaded);
    expect(answers).toEqual(["wrong", "right"]);
    expect(getPasswordPrompt()).toBeNull();
  });

  it.each(["the prompt", "the caller"])("stops asking when %s cancels", async (who) => {
    const controller = new AbortController();
    const rounds: unknown[] = [];
    fakeLoad(async (ask, signal) => {
      rounds.push(await ask(false), signal.aborted, await ask(true));
    });
    const opening = openPdf(source, "plan.pdf", controller.signal);
    await promptShown();

    if (who === "the prompt") cancelPasswordPrompt();
    else controller.abort();
    await opening;

    expect(rounds).toEqual([null, true, null]);
    expect(getPasswordPrompt()).toBeNull();
    expect(controller.signal.aborted).toBe(who === "the caller");
  });

  it("closes the prompt and detaches from the caller's signal when loading fails", async () => {
    const controller = new AbortController();
    let inner: AbortSignal | undefined;
    fakeLoad(async (ask, signal) => {
      inner = signal;
      void ask(false);
      await vi.waitFor(() => expect(getPasswordPrompt()).not.toBeNull());
      throw new Error("broken");
    });

    await expect(openPdf(source, "plan.pdf", controller.signal)).rejects.toThrow("broken");
    expect(getPasswordPrompt()).toBeNull();
    controller.abort();
    expect(inner!.aborted).toBe(false);
  });
});
