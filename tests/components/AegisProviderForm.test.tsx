import { beforeAll, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

beforeAll(() => {
  if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
});
import {
  AegisProviderForm,
  cleanAegisConfigForSave,
  validateAegisConfig,
} from "@/components/providers/forms/AegisProviderForm";
import { APP_SPECS, APP_IDS } from "@/config/appSpecs";
import { APP_ICON_MAP } from "@/config/appConfig";
import { DIRECTORY_APPS } from "@/config/directoryApps";

const fetchModelsMock = vi.fn();
vi.mock("@/lib/api/model-fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/model-fetch")>();
  return {
    ...actual,
    fetchModelsForConfig: (...args: unknown[]) => fetchModelsMock(...args),
  };
});
vi.mock("@/components/JsonEditor", () => ({
  default: ({
    id,
    value,
    onChange,
  }: {
    id?: string;
    value: string;
    onChange: (next: string) => void;
  }) => (
    <textarea
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

describe("AEGIS module configuration & schema contract", () => {
  it("registers aegis in APP_SPECS, APP_IDS, APP_ICON_MAP, and DIRECTORY_APPS", () => {
    expect(APP_IDS).toContain("aegis");
    expect(APP_SPECS.aegis).toMatchObject({
      additive: false,
      localProxy: false,
      routeMode: false,
      stack: false,
      mcp: false,
      skills: false,
      prompts: false,
    });
    expect(APP_ICON_MAP.aegis?.label).toBe("AEGIS");
    expect(DIRECTORY_APPS.some((d) => d.app === "aegis" && d.defaultFolder === ".aegis-v3")).toBe(
      true,
    );
  });

  it("validates AEGIS v3 strict schema and allows optional api_key and wrap_up_ms=0", () => {
    const validLocal = {
      provider: "anthropic",
      api: "anthropic-messages" as const,
      base_url: "http://127.0.0.1:18799",
      model: "glm-5.4",
      reasoning_effort: "high" as const,
      wrap_up_ms: 0,
      repro_grace_ms: 0,
      max_steps: 120,
      judge_model: {
        provider: "anthropic",
        api: "anthropic-messages" as const,
        model: "minimax-m3.1-flash",
        base_url: "",
        reasoning_effort: "low" as const,
      },
      tracks: [
        {
          lane: "track-dsf",
          prompt: "Verify specs",
          hypothesis: "Check crypto",
          provider: "anthropic",
          api: "anthropic-messages" as const,
          model: "deepseek-v4.1-flash",
          base_url: "   ",
          reasoning_effort: "high" as const,
        },
      ],
    };
    expect(validateAegisConfig(validLocal, true)).toBe(true);

    const cleaned = cleanAegisConfigForSave(validLocal);
    expect("api_key" in cleaned).toBe(false);
    expect("base_url" in (cleaned.judge_model ?? {})).toBe(false);
    expect("base_url" in (cleaned.tracks?.[0] ?? {})).toBe(false);
    expect(cleaned.tracks?.[0]?.hypothesis).toBe("Check crypto");
    expect(cleaned.wrap_up_ms).toBe(0);
  });

  it("supports max reasoning_effort, inherited tracks, partial root configs, and unbounded valid URLs", () => {
    const longValidUrl = `https://example.com/${"a".repeat(2100)}`;
    const partial = {
      model: "glm-5.4",
      base_url: longValidUrl,
      reasoning_effort: "max" as const,
      tracks: [{ lane: "track-inherit", prompt: "Analyze binaries" }],
    };
    expect(validateAegisConfig(partial, true)).toBe(true);
    const cleaned = cleanAegisConfigForSave(partial);
    expect(cleaned).toEqual({
      model: "glm-5.4",
      base_url: longValidUrl,
      reasoning_effort: "max",
      tracks: [{ lane: "track-inherit", prompt: "Analyze binaries" }],
    });
  });

  it("rejects invalid URLs, spaces in URLs, overlong strings, unknown fields, and >3 parallel tracks", () => {
    expect(
      validateAegisConfig(
        {
          provider: "anthropic",
          api: "anthropic-messages",
          base_url: "ftp://invalid.local",
          model: "glm-5.4",
          reasoning_effort: "high",
        },
        true,
      ),
    ).toBe(false);

    expect(
      validateAegisConfig(
        {
          base_url: "http://x y",
        },
        true,
      ),
    ).toBe(false);

    expect(
      validateAegisConfig(
        {
          provider: "a".repeat(65),
        },
        true,
      ),
    ).toBe(false);

    expect(
      validateAegisConfig(
        {
          model: "m".repeat(161),
        },
        true,
      ),
    ).toBe(false);

    expect(
      validateAegisConfig(
        {
          api_key: "k".repeat(513),
        },
        true,
      ),
    ).toBe(false);

    expect(
      validateAegisConfig(
        {
          tracks: [{ lane: "t", prompt: "p".repeat(4001) }],
        },
        true,
      ),
    ).toBe(false);

    expect(
      validateAegisConfig(
        {
          tracks: [{ lane: "t", prompt: "ok", hypothesis: "h".repeat(601) }],
        },
        true,
      ),
    ).toBe(false);

    expect(
      validateAegisConfig(
        {
          provider: "anthropic",
          api: "anthropic-messages",
          base_url: "http://127.0.0.1:18799",
          model: "glm-5.4",
          reasoning_effort: "high",
          unknown_extra: true,
        },
        true,
      ),
    ).toBe(false);

    const track = {
      lane: "t",
      prompt: "p",
    };
    expect(
      validateAegisConfig(
        {
          provider: "anthropic",
          api: "anthropic-messages",
          base_url: "http://127.0.0.1:18799",
          model: "glm-5.4",
          reasoning_effort: "high",
          tracks: [track, track, track, track],
        },
        true,
      ),
    ).toBe(false);
  });

  it("isolates fetched models per endpoint (base_url + api) across Lead and Track overrides", async () => {
    fetchModelsMock.mockReset();
    fetchModelsMock.mockImplementation((baseUrl: string) => {
      if (baseUrl === "https://track-relay.example/v1") {
        return Promise.resolve([{ id: "track-only-model", ownedBy: "relay-b" }]);
      }
      return Promise.resolve([
        { id: "deepseek-v4-pro", ownedBy: "workbuddy" },
        { id: "glm-5.4", ownedBy: "workbuddy" },
      ]);
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AegisProviderForm
          appId="aegis"
          submitLabel="Save"
          initialData={{
            name: "WorkBuddy",
            settingsConfig: {
              provider: "openai",
              api: "openai-completions",
              base_url: "http://127.0.0.1:18799/v1",
              api_key: "sk-local-test",
              model: "glm-5.4",
              reasoning_effort: "high",
              tracks: [
                {
                  lane: "track-1",
                  prompt: "Analyze crypto",
                  provider: "openai",
                  api: "openai-completions",
                  base_url: "https://track-relay.example/v1",
                  model: "old-track-model",
                },
              ],
            },
          }}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Initially BOTH Lead and Track 1 have separate Fetch icon buttons (2 total)
    const initialFetchBtns = screen.getAllByRole("button", { name: /fetchModels|获取模型|Fetch/i });
    expect(initialFetchBtns.length).toBe(2);

    // Click Track 1's Fetch button (index 1) -> MUST fetch Track 1's override base_url without populating Lead!
    fireEvent.click(initialFetchBtns[1]);
    await waitFor(() => {
      expect(fetchModelsMock).toHaveBeenCalledWith(
        "https://track-relay.example/v1",
        "sk-local-test",
        false,
        undefined,
        undefined,
        { apiFormat: "openai-completions" },
      );
    });

    // Track 1 now has a ModelDropdown while Lead STILL has NO dropdown (only 1 Select-model dropdown exists!)
    await waitFor(() => {
      const dropdownBtns = screen.getAllByRole("button", {
        name: /searchModelAriaLabel|Select model|搜索|选择模型/i,
      });
      expect(dropdownBtns.length).toBe(1);
    });

    // Open Track 1's dropdown and confirm `track-only-model` is present (and NOT Lead's `deepseek-v4-pro`)
    const trackDropdownBtn = screen.getByRole("button", {
      name: /searchModelAriaLabel|Select model|搜索|选择模型/i,
    });
    fireEvent.click(trackDropdownBtn);
    await waitFor(() => {
      expect(screen.getByText("track-only-model")).toBeTruthy();
      expect(screen.queryByText("deepseek-v4-pro")).toBeNull();
    });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Now click Lead's untouched Fetch button (index 0) -> fetches Lead's base_url into Lead's OWN bucket!
    const btnsAfterTrack = screen.getAllByRole("button", { name: /fetchModels|获取模型|Fetch/i });
    fireEvent.click(btnsAfterTrack[0]);

    await waitFor(() => {
      expect(fetchModelsMock).toHaveBeenCalledWith(
        "http://127.0.0.1:18799/v1",
        "sk-local-test",
        false,
        undefined,
        undefined,
        { apiFormat: "openai-completions" },
      );
      const dropdownBtns = screen.getAllByRole("button", {
        name: /searchModelAriaLabel|Select model|搜索|选择模型/i,
      });
      expect(dropdownBtns.length).toBe(2);
    });

    // Open Lead's dropdown (index 0) and assert `deepseek-v4-pro` IS present while `track-only-model` is NOT!
    const allDropdowns = screen.getAllByRole("button", {
      name: /searchModelAriaLabel|Select model|搜索|选择模型/i,
    });
    fireEvent.click(allDropdowns[0]);
    await waitFor(() => {
      expect(screen.getByText("deepseek-v4-pro")).toBeTruthy();
      expect(screen.queryByText("track-only-model")).toBeNull();
    });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Changing Track 1's override base_url automatically drops Track 1 back to 0 cached models (only Lead keeps its dropdown)!
    const trackUrlInput = document.getElementById("aegis-track-0-base-url") as HTMLInputElement;
    fireEvent.change(trackUrlInput, { target: { value: "https://third-relay.example/v1" } });
    await waitFor(() => {
      const dropdownBtns = screen.getAllByRole("button", {
        name: /searchModelAriaLabel|Select model|搜索|选择模型/i,
      });
      expect(dropdownBtns.length).toBe(1);
    });
    const btnsAfterUrlChange = screen.getAllByRole("button", { name: /fetchModels|获取模型|Fetch/i });
    fireEvent.click(btnsAfterUrlChange[btnsAfterUrlChange.length - 1]);
    await waitFor(() => {
      expect(fetchModelsMock).toHaveBeenCalledWith(
        "https://third-relay.example/v1",
        "sk-local-test",
        false,
        undefined,
        undefined,
        { apiFormat: "openai-completions" },
      );
    });
  });
});
