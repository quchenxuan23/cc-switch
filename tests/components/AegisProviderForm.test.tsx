import { describe, expect, it } from "vitest";
import {
  cleanAegisConfigForSave,
  validateAegisConfig,
} from "@/components/providers/forms/AegisProviderForm";
import { APP_SPECS, APP_IDS } from "@/config/appSpecs";
import { APP_ICON_MAP } from "@/config/appConfig";
import { DIRECTORY_APPS } from "@/config/directoryApps";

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
});
