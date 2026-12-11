import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import JsonEditor from "@/components/JsonEditor";
import { BasicFormFields } from "./BasicFormFields";
import { ModelInputWithFetch } from "./shared";
import type { ProviderFormProps, ProviderFormValues } from "./ProviderForm";
import type { ProviderFormData } from "@/lib/schemas/provider";
import {
  fetchModelsForConfig,
  showFetchModelsError,
  type FetchedModel,
} from "@/lib/api/model-fetch";
import { toast } from "@/lib/toast";
import { normalizeProviderKey } from "./helpers/providerKey";
import { useDarkMode } from "@/hooks/useDarkMode";
import { useProvidersQuery } from "@/lib/query/queries";
import { generateUUID } from "@/utils/uuid";

const API_FORMATS = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
] as const;
const REASONING_EFFORTS = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

type AegisApi = (typeof API_FORMATS)[number];
type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
type ModelConfig = {
  provider?: string;
  api?: AegisApi;
  model: string;
  base_url?: string;
  reasoning_effort?: ReasoningEffort;
};
type TrackConfig = {
  lane: string;
  prompt: string;
  hypothesis?: string;
  model?: string;
  provider?: string;
  api?: AegisApi;
  base_url?: string;
  reasoning_effort?: ReasoningEffort;
};
type AegisConfig = {
  provider?: string;
  api?: AegisApi;
  base_url?: string;
  api_key?: string;
  model?: string;
  reasoning_effort?: ReasoningEffort;
  max_steps?: number;
  wrap_up_ms?: number;
  repro_grace_ms?: number;
  judge_model?: ModelConfig;
  swap_models?: ModelConfig[];
  tracks?: TrackConfig[];
};

const ROOT_FIELDS = new Set([
  "provider",
  "api",
  "base_url",
  "api_key",
  "model",
  "reasoning_effort",
  "max_steps",
  "wrap_up_ms",
  "repro_grace_ms",
  "judge_model",
  "swap_models",
  "tracks",
]);
const MODEL_FIELDS = new Set([
  "provider",
  "api",
  "model",
  "base_url",
  "reasoning_effort",
]);
const TRACK_FIELDS = new Set([...MODEL_FIELDS, "lane", "prompt", "hypothesis"]);

const isHttpUrl = (value: string): boolean => {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
};

const emptyModel = (): ModelConfig => ({
  provider: "anthropic",
  api: "anthropic-messages",
  model: "",
  reasoning_effort: "high",
});

const emptyTrack = (index: number): TrackConfig => ({
  lane: `track-${index + 1}`,
  prompt: "",
  provider: "anthropic",
  api: "anthropic-messages",
  model: "",
  reasoning_effort: "high",
});

const emptyConfig = (): AegisConfig => ({
  provider: "anthropic",
  api: "anthropic-messages",
  base_url: "",
  model: "",
  reasoning_effort: "high",
  swap_models: [],
  tracks: [],
});

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

function cleanModelForSave<T extends ModelConfig | TrackConfig>(
  entry: T,
  track = false,
): T {
  const out: Record<string, unknown> = {};
  if (track) {
    const tr = entry as TrackConfig;
    out.lane = tr.lane.trim();
    out.prompt = tr.prompt.trim();
    if (tr.hypothesis?.trim()) out.hypothesis = tr.hypothesis.trim();
    if (tr.model?.trim()) out.model = tr.model.trim();
  } else {
    out.model = (entry as ModelConfig).model.trim();
  }
  if (entry.provider?.trim()) out.provider = entry.provider.trim();
  if (entry.api) out.api = entry.api;
  if (entry.base_url?.trim()) out.base_url = entry.base_url.trim();
  if (entry.reasoning_effort) out.reasoning_effort = entry.reasoning_effort;
  return out as T;
}

export function cleanAegisConfigForSave(config: AegisConfig): AegisConfig {
  const out: AegisConfig = {};
  if (config.provider?.trim()) out.provider = config.provider.trim();
  if (config.api) out.api = config.api;
  if (config.base_url?.trim()) out.base_url = config.base_url.trim();
  if (config.api_key?.trim()) out.api_key = config.api_key.trim();
  if (config.model?.trim()) out.model = config.model.trim();
  if (config.reasoning_effort) out.reasoning_effort = config.reasoning_effort;
  if (config.max_steps !== undefined) out.max_steps = config.max_steps;
  if (config.wrap_up_ms !== undefined) out.wrap_up_ms = config.wrap_up_ms;
  if (config.repro_grace_ms !== undefined) {
    out.repro_grace_ms = config.repro_grace_ms;
  }
  if (config.judge_model) {
    out.judge_model = cleanModelForSave(config.judge_model, false);
  }
  if (config.swap_models?.length) {
    out.swap_models = config.swap_models.map((m) => cleanModelForSave(m, false));
  }
  if (config.tracks?.length) {
    out.tracks = config.tracks.map((tr) => cleanModelForSave(tr, true));
  }
  return out;
}

function sanitizeInitialConfig(value: unknown): AegisConfig {
  const source = asObject(value);
  if (!source) return emptyConfig();
  const clean: Record<string, unknown> = {};
  for (const field of ROOT_FIELDS) {
    if (field in source) clean[field] = source[field];
  }
  if (asObject(clean.judge_model)) {
    clean.judge_model = Object.fromEntries(
      Object.entries(clean.judge_model as Record<string, unknown>).filter(([key]) =>
        MODEL_FIELDS.has(key),
      ),
    );
  }
  for (const field of ["swap_models", "tracks"] as const) {
    const allowed = field === "tracks" ? TRACK_FIELDS : MODEL_FIELDS;
    if (Array.isArray(clean[field])) {
      clean[field] = (clean[field] as unknown[]).map((entry) => {
        const object = asObject(entry);
        if (!object) return entry;
        return Object.fromEntries(
          Object.entries(object).filter(([key]) => allowed.has(key)),
        );
      });
    }
  }
  return { ...emptyConfig(), ...clean } as AegisConfig;
}

function checkOptStr(
  val: unknown,
  maxLen: number,
  required = false,
): boolean {
  if (val === undefined) return !required;
  if (typeof val !== "string") return false;
  const trimmed = val.trim();
  if (required && !trimmed) return false;
  return [...trimmed].length <= maxLen;
}

function validateModel(
  value: unknown,
  track = false,
  complete = false,
): boolean {
  const model = asObject(value);
  if (!model) return false;
  const allowed = track ? TRACK_FIELDS : MODEL_FIELDS;
  if (Object.keys(model).some((key) => !allowed.has(key))) return false;
  if (!checkOptStr(model.provider, 64, false)) return false;
  if (!checkOptStr(model.model, 160, !track && complete)) return false;
  if (
    model.api !== undefined &&
    (typeof model.api !== "string" || !API_FORMATS.includes(model.api as AegisApi))
  ) {
    return false;
  }
  if (
    model.reasoning_effort !== undefined &&
    (typeof model.reasoning_effort !== "string" ||
      !REASONING_EFFORTS.includes(model.reasoning_effort as ReasoningEffort))
  ) {
    return false;
  }
  if (model.base_url !== undefined) {
    if (typeof model.base_url !== "string") return false;
    const trimmedUrl = model.base_url.trim();
    if (complete && trimmedUrl && !isHttpUrl(trimmedUrl)) {
      return false;
    }
  }
  if (track) {
    if (!checkOptStr(model.lane, 64, complete)) return false;
    if (!checkOptStr(model.prompt, 4000, complete)) return false;
    if (!checkOptStr(model.hypothesis, 600, false)) return false;
  }
  return true;
}

export function validateAegisConfig(
  value: unknown,
  complete = false,
): value is AegisConfig {
  const config = asObject(value);
  if (!config || Object.keys(config).some((key) => !ROOT_FIELDS.has(key))) {
    return false;
  }
  if (!checkOptStr(config.provider, 64, false)) return false;
  if (!checkOptStr(config.api_key, 512, false)) return false;
  if (!checkOptStr(config.model, 160, false)) return false;
  if (
    config.api !== undefined &&
    (typeof config.api !== "string" || !API_FORMATS.includes(config.api as AegisApi))
  ) {
    return false;
  }
  if (
    config.reasoning_effort !== undefined &&
    (typeof config.reasoning_effort !== "string" ||
      !REASONING_EFFORTS.includes(config.reasoning_effort as ReasoningEffort))
  ) {
    return false;
  }
  if (config.base_url !== undefined) {
    if (typeof config.base_url !== "string") return false;
    const trimmedUrl = config.base_url.trim();
    if (complete && trimmedUrl && !isHttpUrl(trimmedUrl)) {
      return false;
    }
  }
  if (
    config.max_steps !== undefined &&
    (!Number.isInteger(config.max_steps) ||
      Number(config.max_steps) < 1 ||
      Number(config.max_steps) > 10_000)
  ) {
    return false;
  }
  for (const field of ["wrap_up_ms", "repro_grace_ms"] as const) {
    if (
      config[field] !== undefined &&
      (!Number.isInteger(config[field]) ||
        Number(config[field]) < 0 ||
        Number(config[field]) > 300_000)
    ) {
      return false;
    }
  }
  if (
    config.judge_model !== undefined &&
    !validateModel(config.judge_model, false, complete)
  ) {
    return false;
  }
  if (config.swap_models !== undefined) {
    if (
      !Array.isArray(config.swap_models) ||
      config.swap_models.length > 16 ||
      !config.swap_models.every((model) => validateModel(model, false, complete))
    ) {
      return false;
    }
  }
  if (config.tracks !== undefined) {
    if (
      !Array.isArray(config.tracks) ||
      config.tracks.length > 3 ||
      !config.tracks.every((track) => validateModel(track, true, complete))
    ) {
      return false;
    }
  }
  return true;
}

type Preset = { id: string; name: string; nameKey: string; config: AegisConfig };
const PRESETS: Preset[] = [
  {
    id: "workbuddy-swarm",
    name: "WorkBuddy three-model swarm",
    nameKey: "aegis.form.presets.workbuddySwarm",
    config: {
      ...emptyConfig(),
      provider: "anthropic",
      api: "anthropic-messages",
      base_url: "http://127.0.0.1:18799",
      model: "glm-5.4",
      judge_model: {
        provider: "anthropic",
        api: "anthropic-messages",
        model: "minimax-m3.1-flash",
        base_url: "http://127.0.0.1:18799",
        reasoning_effort: "low",
      },
      tracks: [
        {
          lane: "track-dsf",
          prompt:
            "Parallel CTF track: analyze specifications, code, scripts, and cryptography/protocol logic; verify findings via submit_fact.",
          provider: "anthropic",
          api: "anthropic-messages",
          model: "deepseek-v4.1-flash",
          base_url: "http://127.0.0.1:18799",
          reasoning_effort: "high",
        },
      ],
      swap_models: [
        {
          provider: "anthropic",
          api: "anthropic-messages",
          model: "kimi-k3.1-pro",
          base_url: "http://127.0.0.1:18799",
          reasoning_effort: "high",
        },
      ],
    },
  },
  {
    id: "deepseek-anthropic",
    name: "DeepSeek Anthropic",
    nameKey: "aegis.form.presets.deepseekAnthropic",
    config: {
      ...emptyConfig(),
      provider: "anthropic",
      api: "anthropic-messages",
      base_url: "https://api.deepseek.com/anthropic",
      model: "deepseek-chat",
    },
  },
  {
    id: "openai-codex",
    name: "OpenAI Codex / Responses",
    nameKey: "aegis.form.presets.openaiCodex",
    config: {
      ...emptyConfig(),
      provider: "openai",
      api: "openai-responses",
      base_url: "https://api.openai.com/v1",
      model: "gpt-5-codex",
    },
  },
  {
    id: "anthropic-claude",
    name: "Anthropic Claude",
    nameKey: "aegis.form.presets.anthropicClaude",
    config: {
      ...emptyConfig(),
      provider: "anthropic",
      api: "anthropic-messages",
      base_url: "https://api.anthropic.com",
      model: "claude-sonnet-4-5",
    },
  },
  {
    id: "openai-compatible",
    name: "Custom OpenAI-compatible endpoint",
    nameKey: "aegis.form.presets.openaiCompatible",
    config: {
      ...emptyConfig(),
      provider: "openai-compatible",
      api: "openai-completions",
      base_url: "https://api.example.com/v1",
      model: "your-model",
    },
  },
];

const apiLabel: Record<AegisApi, string> = {
  "openai-completions": "OpenAI Chat Completions",
  "openai-responses": "OpenAI Responses",
  "anthropic-messages": "Anthropic Messages",
  "google-generative-ai": "Google Generative AI",
};

function Field({
  id,
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  required = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        required={required}
      />
    </div>
  );
}

function ApiSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: AegisApi;
  onChange: (value: AegisApi) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{t("aegis.form.api", { defaultValue: "API protocol" })}</Label>
      <Select value={value} onValueChange={(next) => onChange(next as AegisApi)}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {API_FORMATS.map((api) => (
            <SelectItem key={api} value={api}>
              {apiLabel[api]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function EffortSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: ReasoningEffort;
  onChange: (value: ReasoningEffort) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>
        {t("aegis.form.reasoningEffort", { defaultValue: "Reasoning effort" })}
      </Label>
      <Select
        value={value}
        onValueChange={(next) => onChange(next as ReasoningEffort)}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {REASONING_EFFORTS.map((effort) => (
            <SelectItem key={effort} value={effort}>
              {effort}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function endpointCacheKey(baseUrl: string | undefined, api: AegisApi | undefined): string {
  const normalizedUrl = (baseUrl ?? "").trim().replace(/\/+$/, "");
  const normalizedApi = (api ?? "").trim();
  return `${normalizedApi}|${normalizedUrl}`;
}

function ModelEditor({
  id,
  title,
  value,
  onChange,
  onRemove,
  track = false,
  fetchedModels,
  fetchingModels,
  onFetchModels,
}: {
  id: string;
  title: string;
  value: ModelConfig | TrackConfig;
  onChange: (value: ModelConfig | TrackConfig) => void;
  onRemove?: () => void;
  track?: boolean;
  fetchedModels: FetchedModel[];
  fetchingModels: boolean;
  onFetchModels: (overrideBaseUrl?: string, overrideApi?: AegisApi) => void;
}) {
  const { t } = useTranslation();
  const model = value as TrackConfig;
  const update = (patch: Partial<TrackConfig>) => onChange({ ...value, ...patch });
  return (
    <section className="space-y-3 border-l-2 border-border pl-3">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-medium text-fg-1">{title}</h4>
        {onRemove && (
          <Button
            type="button"
            size="icon-compact"
            variant="ghost"
            onClick={onRemove}
            aria-label={t("aegis.form.remove", { defaultValue: "Remove" })}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
      {track && (
        <>
          <Field
            id={`${id}-lane`}
            label={t("aegis.form.lane", { defaultValue: "Lane" })}
            value={model.lane ?? ""}
            onChange={(lane) => update({ lane })}
            required
          />
          <div className="space-y-2">
            <Label htmlFor={`${id}-prompt`}>
              {t("aegis.form.trackPrompt", { defaultValue: "Track prompt" })}
            </Label>
            <Textarea
              id={`${id}-prompt`}
              value={model.prompt ?? ""}
              onChange={(event) => update({ prompt: event.target.value })}
              className="min-h-20"
              required
            />
          </div>
        </>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          id={`${id}-provider`}
          label={t("aegis.form.provider", { defaultValue: "Provider" })}
          value={value.provider ?? ""}
          onChange={(provider) => update({ provider: provider || undefined })}
        />
        <ApiSelect
          id={`${id}-api`}
          value={value.api ?? "anthropic-messages"}
          onChange={(api) => update({ api })}
        />
        <div className="min-w-0 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${id}-model`}>
              {t("aegis.form.model", { defaultValue: "Model" })}
            </Label>
            {fetchedModels.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-xs text-muted-foreground"
                onClick={() =>
                  onFetchModels(value.base_url?.trim() || undefined, value.api)
                }
                disabled={fetchingModels}
                aria-label={t("providerForm.fetchModels")}
              >
                <RefreshCw className="mr-1 h-3 w-3" />
                {t("providerForm.fetchModels")}
              </Button>
            )}
          </div>
          <ModelInputWithFetch
            id={`${id}-model`}
            value={value.model ?? ""}
            onChange={(modelName) => update({ model: modelName || undefined })}
            placeholder="deepseek-v4.1-flash"
            fetchedModels={fetchedModels}
            isLoading={fetchingModels}
            onFetch={() =>
              onFetchModels(value.base_url?.trim() || undefined, value.api)
            }
          />
        </div>
        <Field
          id={`${id}-base-url`}
          label={t("aegis.form.baseUrl", { defaultValue: "Base URL override" })}
          value={value.base_url ?? ""}
          onChange={(base_url) => update({ base_url })}
          placeholder="https://api.example.com/v1"
        />
        <EffortSelect
          id={`${id}-effort`}
          value={value.reasoning_effort ?? "high"}
          onChange={(reasoning_effort) => update({ reasoning_effort })}
        />
      </div>
    </section>
  );
}

export function AegisProviderForm({
  appId,
  providerId,
  initialData,
  onSubmit,
  onCancel,
  submitLabel,
  showButtons = true,
  onSubmittingChange,
  onSubmitReadyChange,
  onAccountLoginChange,
}: ProviderFormProps) {
  const { t } = useTranslation();
  const darkMode = useDarkMode();
  const isEdit = Boolean(initialData);
  const [config, setConfig] = useState<AegisConfig>(() =>
    sanitizeInitialConfig(initialData?.settingsConfig),
  );
  const [jsonText, setJsonText] = useState(() =>
    JSON.stringify(sanitizeInitialConfig(initialData?.settingsConfig), null, 2),
  );
  const [jsonValid, setJsonValid] = useState(true);
  const [presetId, setPresetId] = useState("custom");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fetchedModelsByKey, setFetchedModelsByKey] = useState<
    Record<string, FetchedModel[]>
  >({});
  const [fetchingKeys, setFetchingKeys] = useState<Record<string, boolean>>({});
  const fetchEpochByKeyRef = useRef<Record<string, number>>({});
  const [generatedKey] = useState(() => `aegis-${generateUUID()}`);
  const form = useForm<ProviderFormData>({
    defaultValues: {
      name: initialData?.name ?? "",
      notes: initialData?.notes ?? "",
      websiteUrl: initialData?.websiteUrl ?? "",
      icon: initialData?.icon ?? "shield-check",
      iconColor: initialData?.iconColor ?? "",
      settingsConfig: jsonText,
    },
  });
  const name = form.watch("name");
  const providerKey = useMemo(
    () => normalizeProviderKey(name.trim()) || generatedKey,
    [generatedKey, name],
  );
  const { data: existing } = useProvidersQuery(appId);
  const duplicate =
    !isEdit &&
    Object.prototype.hasOwnProperty.call(existing?.providers ?? {}, providerKey);
  const baseUrlValid = !config.base_url?.trim() || isHttpUrl(config.base_url);
  const ready = Boolean(
    jsonValid &&
      name.trim() &&
      providerKey &&
      baseUrlValid &&
      validateAegisConfig(config, true) &&
      !duplicate,
  );

  useEffect(() => {
    onSubmitReadyChange?.(ready);
  }, [ready, onSubmitReadyChange]);
  useEffect(() => {
    onAccountLoginChange?.(false);
  }, [onAccountLoginChange]);

  const leadEndpointKey = endpointCacheKey(config.base_url, config.api);
  const modelsForSlot = (
    overrideBaseUrl?: string,
    overrideApi?: AegisApi,
  ): FetchedModel[] => {
    const key = endpointCacheKey(
      overrideBaseUrl?.trim() ? overrideBaseUrl : config.base_url,
      overrideApi ?? config.api,
    );
    return fetchedModelsByKey[key] ?? [];
  };
  const isFetchingSlot = (
    overrideBaseUrl?: string,
    overrideApi?: AegisApi,
  ): boolean => {
    const key = endpointCacheKey(
      overrideBaseUrl?.trim() ? overrideBaseUrl : config.base_url,
      overrideApi ?? config.api,
    );
    return Boolean(fetchingKeys[key]);
  };

  const handleFetchModels = async (
    overrideBaseUrl?: string,
    overrideApi?: AegisApi,
  ) => {
    const targetUrl = (overrideBaseUrl ?? config.base_url ?? "").trim();
    const targetApi = overrideApi ?? config.api;
    const targetKey = (config.api_key ?? "").trim();
    if (!targetUrl || !isHttpUrl(targetUrl)) {
      showFetchModelsError(null, t, {
        hasApiKey: Boolean(targetKey),
        hasBaseUrl: false,
      });
      return;
    }
    const cacheKey = endpointCacheKey(targetUrl, targetApi);
    const epoch = (fetchEpochByKeyRef.current[cacheKey] ?? 0) + 1;
    fetchEpochByKeyRef.current[cacheKey] = epoch;
    setFetchingKeys((prev) => ({ ...prev, [cacheKey]: true }));
    try {
      const models = await fetchModelsForConfig(
        targetUrl,
        targetKey,
        false,
        undefined,
        undefined,
        { apiFormat: targetApi },
      );
      if (fetchEpochByKeyRef.current[cacheKey] !== epoch) return;
      if (models.length === 0) {
        toast.info(t("providerForm.fetchModelsEmpty"));
        setFetchedModelsByKey((prev) => {
          const next = { ...prev };
          delete next[cacheKey];
          return next;
        });
      } else {
        setFetchedModelsByKey((prev) => ({ ...prev, [cacheKey]: models }));
        toast.success(
          t("providerForm.fetchModelsSuccess", { count: models.length }),
        );
      }
    } catch (fetchErr) {
      if (fetchEpochByKeyRef.current[cacheKey] !== epoch) return;
      showFetchModelsError(fetchErr, t, {
        hasApiKey: Boolean(targetKey),
        hasBaseUrl: true,
      });
    } finally {
      if (fetchEpochByKeyRef.current[cacheKey] === epoch) {
        setFetchingKeys((prev) => ({ ...prev, [cacheKey]: false }));
      }
    }
  };

  const updateConfig = (next: AegisConfig) => {
    setConfig(next);
    setJsonText(JSON.stringify(next, null, 2));
    setJsonValid(validateAegisConfig(next));
  };

  const choosePreset = (id: string) => {
    setPresetId(id);
    if (id === "custom") return;
    const preset = PRESETS.find((item) => item.id === id);
    if (!preset) return;
    updateConfig(JSON.parse(JSON.stringify(preset.config)) as AegisConfig);
    form.setValue("name", t(preset.nameKey, { defaultValue: preset.name }), {
      shouldDirty: true,
    });
    form.setValue("websiteUrl", "", { shouldDirty: true });
  };

  const submit = async (identity: ProviderFormData) => {
    if (!ready || busy) return;
    setBusy(true);
    onSubmittingChange?.(true);
    setError("");
    try {
      const values: ProviderFormValues = {
        ...identity,
        name: identity.name.trim(),
        icon: identity.icon || "shield-check",
        meta: initialData?.meta,
        providerKey: isEdit ? providerId : providerKey,
        presetCategory: initialData?.category ?? "custom",
        settingsConfig: JSON.stringify(cleanAegisConfigForSave(config)),
      };
      await onSubmit(values);
    } catch (submitError) {
      setError(String(submitError));
    } finally {
      setBusy(false);
      onSubmittingChange?.(false);
    }
  };

  const addTrack = () =>
    updateConfig({
      ...config,
      tracks: [...(config.tracks ?? []), emptyTrack(config.tracks?.length ?? 0)],
    });
  const addSwapModel = () =>
    updateConfig({ ...config, swap_models: [...(config.swap_models ?? []), emptyModel()] });

  return (
    <Form {...form}>
      <form
        id="provider-form"
        className="space-y-6"
        onSubmit={form.handleSubmit(submit)}
      >
        <div className="space-y-2">
          <Label htmlFor="aegis-preset">
            {t("aegis.form.preset", { defaultValue: "Configuration preset" })}
          </Label>
          <Select value={presetId} onValueChange={choosePreset}>
            <SelectTrigger id="aegis-preset">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="custom">
                {t("aegis.form.custom", { defaultValue: "Custom" })}
              </SelectItem>
              {PRESETS.map((preset) => (
                <SelectItem key={preset.id} value={preset.id}>
                  {t(preset.nameKey, { defaultValue: preset.name })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <fieldset
          disabled={busy || !jsonValid}
          className="min-w-0 space-y-6 border-0 p-0 disabled:opacity-50"
        >
          <BasicFormFields form={form} />
          <section className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                id="aegis-provider"
                label={t("aegis.form.provider", { defaultValue: "Provider" })}
                value={config.provider ?? ""}
                onChange={(provider) =>
                  updateConfig({ ...config, provider: provider || undefined })
                }
              />
              <ApiSelect
                id="aegis-api"
                value={config.api ?? "anthropic-messages"}
                onChange={(api) => updateConfig({ ...config, api })}
              />
              <Field
                id="aegis-base-url"
                label={t("aegis.form.baseUrl", { defaultValue: "Base URL" })}
                value={config.base_url ?? ""}
                onChange={(base_url) =>
                  updateConfig({ ...config, base_url: base_url || undefined })
                }
                placeholder="https://api.example.com/v1"
              />
              <Field
                id="aegis-api-key"
                label={t("aegis.form.apiKey", {
                  defaultValue: "API key (optional for local bridge/env)",
                })}
                value={config.api_key ?? ""}
                onChange={(api_key) =>
                  updateConfig({
                    ...config,
                    api_key: api_key || undefined,
                  })
                }
                type="password"
              />
              <div className="min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="aegis-model">
                    {t("aegis.form.leadModel", { defaultValue: "Lead model" })}
                  </Label>
                  {(fetchedModelsByKey[leadEndpointKey]?.length ?? 0) > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-1.5 text-xs text-muted-foreground"
                      onClick={() => void handleFetchModels()}
                      disabled={Boolean(fetchingKeys[leadEndpointKey])}
                      aria-label={t("providerForm.fetchModels")}
                    >
                      <RefreshCw className="mr-1 h-3 w-3" />
                      {t("providerForm.fetchModels")}
                    </Button>
                  )}
                </div>
                <ModelInputWithFetch
                  id="aegis-model"
                  value={config.model ?? ""}
                  onChange={(model) =>
                    updateConfig({ ...config, model: model || undefined })
                  }
                  placeholder="glm-5.4"
                  fetchedModels={fetchedModelsByKey[leadEndpointKey] ?? []}
                  isLoading={Boolean(fetchingKeys[leadEndpointKey])}
                  onFetch={() => void handleFetchModels()}
                />
              </div>
              <EffortSelect
                id="aegis-reasoning-effort"
                value={config.reasoning_effort ?? "high"}
                onChange={(reasoning_effort) =>
                  updateConfig({ ...config, reasoning_effort })
                }
              />
            </div>
          </section>
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-fg-1">
                {t("aegis.form.judgeModel", { defaultValue: "Judge model" })}
              </h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  updateConfig({ ...config, judge_model: config.judge_model ? undefined : emptyModel() })
                }
              >
                {config.judge_model
                  ? t("aegis.form.removeJudge", { defaultValue: "Remove judge" })
                  : t("aegis.form.addJudge", { defaultValue: "Add judge" })}
              </Button>
            </div>
            {config.judge_model && (
              <ModelEditor
                id="aegis-judge"
                title={t("aegis.form.asyncJudge", { defaultValue: "Asynchronous judge" })}
                value={config.judge_model}
                onChange={(judge_model) =>
                  updateConfig({ ...config, judge_model: judge_model as ModelConfig })
                }
                fetchedModels={modelsForSlot(
                  config.judge_model.base_url,
                  config.judge_model.api,
                )}
                fetchingModels={isFetchingSlot(
                  config.judge_model.base_url,
                  config.judge_model.api,
                )}
                onFetchModels={(u, a) => void handleFetchModels(u, a)}
              />
            )}
          </section>
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-fg-1">
                {t("aegis.form.tracks", { defaultValue: "Parallel tracks" })}
              </h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addTrack}
                disabled={(config.tracks?.length ?? 0) >= 3}
              >
                <Plus className="h-4 w-4" />
                {t("aegis.form.addTrack", { defaultValue: "Add track" })}
              </Button>
            </div>
            {(config.tracks ?? []).map((track, index) => (
              <ModelEditor
                key={`track-${index}`}
                id={`aegis-track-${index}`}
                title={`${t("aegis.form.track", { defaultValue: "Track" })} ${index + 1}`}
                value={track}
                track
                onChange={(next) => {
                  const tracks = [...(config.tracks ?? [])];
                  tracks[index] = next as TrackConfig;
                  updateConfig({ ...config, tracks });
                }}
                onRemove={() =>
                  updateConfig({
                    ...config,
                    tracks: (config.tracks ?? []).filter((_, i) => i !== index),
                  })
                }
                fetchedModels={modelsForSlot(track.base_url, track.api)}
                fetchingModels={isFetchingSlot(track.base_url, track.api)}
                onFetchModels={(u, a) => void handleFetchModels(u, a)}
              />
            ))}
          </section>
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-fg-1">
                {t("aegis.form.swapModels", { defaultValue: "Swap models" })}
              </h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addSwapModel}
                disabled={(config.swap_models?.length ?? 0) >= 16}
              >
                <Plus className="h-4 w-4" />
                {t("aegis.form.addSwapModel", { defaultValue: "Add model" })}
              </Button>
            </div>
            {(config.swap_models ?? []).map((model, index) => (
              <ModelEditor
                key={`swap-${index}`}
                id={`aegis-swap-${index}`}
                title={`${t("aegis.form.swapModel", { defaultValue: "Swap model" })} ${index + 1}`}
                value={model}
                onChange={(next) => {
                  const swap_models = [...(config.swap_models ?? [])];
                  swap_models[index] = next as ModelConfig;
                  updateConfig({ ...config, swap_models });
                }}
                onRemove={() =>
                  updateConfig({
                    ...config,
                    swap_models: (config.swap_models ?? []).filter((_, i) => i !== index),
                  })
                }
                fetchedModels={modelsForSlot(model.base_url, model.api)}
                fetchingModels={isFetchingSlot(model.base_url, model.api)}
                onFetchModels={(u, a) => void handleFetchModels(u, a)}
              />
            ))}
          </section>
          <div className="grid gap-3 sm:grid-cols-3">
            {([
              ["max_steps", "aegis.form.maxSteps", "Max steps"],
              ["wrap_up_ms", "aegis.form.wrapUpMs", "Wrap-up timeout (ms)"],
              ["repro_grace_ms", "aegis.form.reproGraceMs", "Reproduction grace (ms)"],
            ] as const).map(([field, key, fallback]) => (
              <Field
                key={field}
                id={`aegis-${field}`}
                label={t(key, { defaultValue: fallback })}
                type="number"
                value={config[field] === undefined ? "" : String(config[field])}
                onChange={(raw) => {
                  const number = Number(raw);
                  const minVal = field === "max_steps" ? 1 : 0;
                  const maxVal = field === "max_steps" ? 10_000 : 300_000;
                  updateConfig({
                    ...config,
                    [field]:
                      raw.trim() &&
                      Number.isInteger(number) &&
                      number >= minVal &&
                      number <= maxVal
                        ? number
                        : undefined,
                  });
                }}
              />
            ))}
          </div>
        </fieldset>
        <section className="space-y-2">
          <Label htmlFor="aegis-settings-config">
            {t("provider.configJson")}
          </Label>
          <JsonEditor
            id="aegis-settings-config"
            ariaLabel={t("provider.configJson")}
            value={jsonText}
            darkMode={darkMode}
            language="json"
            showValidation
            height={Math.max(160, jsonText.split("\n").length * 20 + 20)}
            onChange={(text) => {
              setJsonText(text);
              try {
                const parsed: unknown = JSON.parse(text);
                if (!validateAegisConfig(parsed)) throw new Error("invalid aegis schema");
                setConfig(parsed);
                setJsonValid(true);
              } catch {
                setJsonValid(false);
              }
            }}
          />
          {!jsonValid && (
            <p role="alert" className="text-xs text-destructive">
              {t("aegis.form.invalidJson", {
                defaultValue: "JSON must match the AEGIS config schema and field limits.",
              })}
            </p>
          )}
        </section>
        {showButtons && (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !ready}>
              {submitLabel}
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}
