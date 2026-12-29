import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  MapPin,
  Megaphone,
  Plus,
  Radio,
  Satellite,
  Send,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  clearActiveDamTelemetry,
  createBulletin,
  createIncident,
  getDamTelemetry,
  getTelegramBotStatus,
  getZaloBotStatus,
  ingestSentinel1Stac,
  recordDamTelemetry,
  runIncidentAiFilter,
  searchSentinel1Stac,
  updateFieldSurvey,
  updateIncidentStatus,
  verifyFieldSurvey,
} from "../services/api";
import type {
  DamTelemetryRecord,
  FieldCalibrationProfile,
  FieldSurveyRecord,
  FloodIncident,
  OperationalBulletin,
  PredictFloodResponse,
  StacSceneCandidate,
  TelegramBotStatus,
  ZaloBotStatus,
} from "../types/flood";

interface Props {
  apiKey: string;
  onApiKeyChange: (key: string) => void;
  open: boolean;
  initialTab?: "telemetry" | "bulletins" | "incidents" | "surveys" | "sar_stac";
  prefillLatLon?: { lat: number; lon: number } | null;
  prediction: PredictFloodResponse | null;
  dischargeRate: number;
  rainfall24h: number;
  tideLevel: number;
  infraState: "S0" | "S1" | "S2";
  culvertAlpha?: number;
  fieldSurveys: FieldSurveyRecord[];
  incidents: FloodIncident[];
  bulletins: OperationalBulletin[];
  fieldCalibration?: FieldCalibrationProfile | null;
  onClose: () => void;
  onRefreshOps: () => void;
  onRefreshMetadata?: () => void;
}

const inputCls =
  "w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-100 dark:placeholder:text-slate-500";

const selectCls =
  "rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-sky-500 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-100";

export function OpsCenterModal({
  apiKey,
  onApiKeyChange,
  open,
  initialTab = "bulletins",
  prefillLatLon,
  prediction,
  dischargeRate,
  rainfall24h,
  tideLevel,
  infraState,
  fieldSurveys,
  incidents,
  bulletins,
  fieldCalibration,
  onClose,
  onRefreshOps,
  onRefreshMetadata,
}: Props) {
  const [tab, setTab] = useState<"telemetry" | "bulletins" | "incidents" | "surveys" | "sar_stac">(initialTab);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Tier-2 Dam Telemetry form state
  const [telDischarge, setTelDischarge] = useState(String(dischargeRate));
  const [telCungSon, setTelCungSon] = useState("");
  const [telRain, setTelRain] = useState("");
  const [telTide, setTelTide] = useState("");
  const [telSourceRef, setTelSourceRef] = useState("Công điện EVN/SBH & Ban Chỉ huy PCTT");
  const [telOperator, setTelOperator] = useState("Trực ban Chỉ huy PCTT");
  const [telTtlHours, setTelTtlHours] = useState("6");
  const [telNotes, setTelNotes] = useState("");
  const [telUseFieldCulverts, setTelUseFieldCulverts] = useState(false);
  const [activeTelemetry, setActiveTelemetry] = useState<DamTelemetryRecord | null>(null);
  const [telemetryHistory, setTelemetryHistory] = useState<DamTelemetryRecord[]>([]);
  const [tgStatus, setTgStatus] = useState<TelegramBotStatus | null>(null);
  const [zaloStatus, setZaloStatus] = useState<ZaloBotStatus | null>(null);

  // Tier-3 STAC SAR search/ingest state
  const [stacScenes, setStacScenes] = useState<StacSceneCandidate[]>([]);
  const [stacLoading, setStacLoading] = useState(false);
  const [ingestingId, setIngestingId] = useState<string | null>(null);

  // Bulletin form state
  const [bAuthor, setBAuthor] = useState("Trực ban Chỉ huy PCTT");
  const [bTitle, setBTitle] = useState("");
  const [bMsg, setBMsg] = useState("");

  // Incident form & AI spam filter state
  const [incLoc, setIncLoc] = useState("");
  const [incLat, setIncLat] = useState(prefillLatLon ? String(prefillLatLon.lat) : "13.0004");
  const [incLon, setIncLon] = useState(prefillLatLon ? String(prefillLatLon.lon) : "109.2938");
  const [incCat, setIncCat] = useState<FloodIncident["category"]>("FLOOD_DEPTH");
  const [incSev, setIncSev] = useState<FloodIncident["severity"]>("WARNING");
  const [incDepth, setIncDepth] = useState("0.45");
  const [incReporter, setIncReporter] = useState("Tổ công tác hiện trường");
  const [incDesc, setIncDesc] = useState("");
  const [aiFiltering, setAiFiltering] = useState(false);
  const [aiFilterView, setAiFilterView] = useState<"ALL" | "UNCHECKED" | "VALID" | "SPAM">("ALL");

  // Field survey edit state
  const [selectedCpId, setSelectedCpId] = useState<string>(fieldSurveys[0]?.checkpoint_id ?? "CT01-CP-07");
  const [svChainage, setSvChainage] = useState("");
  const [svType, setSvType] = useState("Cống hộp BTCT");
  const [svWidth, setSvWidth] = useState("");
  const [svBarrels, setSvBarrels] = useState("");
  const [svWestHwm, setSvWestHwm] = useState("");
  const [svEastHwm, setSvEastHwm] = useState("");
  const [svBlockage, setSvBlockage] = useState("");
  const [svSurveyor, setSvSurveyor] = useState("");
  const [svNotes, setSvNotes] = useState("");
  const [reviewerName, setReviewerName] = useState("");

  const loadTelemetry = () => {
    getDamTelemetry(15)
      .then((res) => {
        setActiveTelemetry(res.active);
        setTelemetryHistory(res.items);
      })
      .catch((err: Error) => {
        setStatusMsg(`Không thể tải trạng thái xả đập Tầng 2: ${err.message}`);
      });
  };

  const loadTelegramStatus = () => {
    getTelegramBotStatus()
      .then((res) => setTgStatus(res))
      .catch(() => {
        // Non-blocking status strip
      });
    getZaloBotStatus()
      .then((res) => setZaloStatus(res))
      .catch(() => {
        // Non-blocking status strip
      });
  };

  useEffect(() => {
    if (fieldSurveys.length > 0 && !fieldSurveys.some((s) => s.checkpoint_id === selectedCpId)) {
      setSelectedCpId(fieldSurveys[0].checkpoint_id);
    }
  }, [fieldSurveys, selectedCpId]);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      loadTelemetry();
      loadTelegramStatus();
      if (prefillLatLon) {
        setIncLat(String(prefillLatLon.lat));
        setIncLon(String(prefillLatLon.lon));
      }
    }
  }, [open, initialTab, prefillLatLon]);

  if (!open) return null;

  const verifiedCount = fieldSurveys.filter((f) => f.survey_status === "VERIFIED").length;
  const fieldCulvertReady = Boolean(fieldCalibration?.ready_for_simulation);

  const handleRecordTelemetry = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const saved = await recordDamTelemetry(
        {
          discharge_rate: Number(telDischarge),
          cung_son_level_m: telCungSon ? Number(telCungSon) : null,
          rainfall_24h: telRain ? Number(telRain) : null,
          tide_level: telTide ? Number(telTide) : null,
          source_ref: telSourceRef,
          operator: telOperator,
          ttl_hours: Number(telTtlHours) || 6,
          notes: telNotes,
          use_field_verified_culverts: fieldCulvertReady && telUseFieldCulverts,
        },
        apiKey
      );
      setStatusMsg(
        `Đã kích hoạt xả đập Live Tầng 2 (${saved.discharge_rate.toLocaleString("vi-VN")} m³/s, hiệu lực ${saved.remaining_minutes} phút) lên cổng Cảnh báo Dân (/).`
      );
      loadTelemetry();
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi cập nhật xả đập Tầng 2: ${(err as Error).message}`);
    }
  };

  const applyDraftTelemetry = (draft: {
    discharge_rate?: number | null;
    cung_son_level_m?: number | null;
    rainfall_24h?: number | null;
    tide_level?: number | null;
    source_ref?: string;
    notes?: string;
  }) => {
    if (draft.discharge_rate !== undefined && draft.discharge_rate !== null) setTelDischarge(String(draft.discharge_rate));
    if (draft.cung_son_level_m !== undefined && draft.cung_son_level_m !== null) setTelCungSon(String(draft.cung_son_level_m));
    if (draft.rainfall_24h !== undefined && draft.rainfall_24h !== null) setTelRain(String(draft.rainfall_24h));
    if (draft.tide_level !== undefined && draft.tide_level !== null) setTelTide(String(draft.tide_level));
    if (draft.source_ref) setTelSourceRef(draft.source_ref);
    if (draft.notes !== undefined) setTelNotes(draft.notes);
  };

  const handleImportTelemetryFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith(".json")) {
        const parsed = JSON.parse(text);
        const row = Array.isArray(parsed) ? parsed[0] : parsed;
        applyDraftTelemetry({ ...row, source_ref: row?.source_ref || `File ${file.name}` });
      } else {
        const lines = text.trim().split(/\r?\n/);
        if (lines.length < 2) throw new Error("CSV cần ít nhất 1 dòng tiêu đề và 1 dòng dữ liệu");
        const headers = lines[0].split(",").map((h) => h.trim());
        const vals = lines[1].split(",").map((v) => v.trim());
        const row: Record<string, string> = {};
        headers.forEach((h, i) => {
          row[h] = vals[i] ?? "";
        });
        applyDraftTelemetry({
          discharge_rate: row.discharge_rate ? Number(row.discharge_rate) : null,
          cung_son_level_m: row.cung_son_level_m ? Number(row.cung_son_level_m) : null,
          rainfall_24h: row.rainfall_24h ? Number(row.rainfall_24h) : null,
          tide_level: row.tide_level ? Number(row.tide_level) : null,
          source_ref: row.source_ref || `CSV ${file.name}`,
          notes: row.notes || "",
        });
      }
      setStatusMsg(`Đã nạp bản nháp từ tệp ${file.name}. Kiểm tra lại số liệu rồi bấm Kích hoạt.`);
    } catch (err) {
      setStatusMsg(`Lỗi đọc tệp CSV/JSON: ${(err as Error).message}`);
    }
  };

  const handleSearchStac = async () => {
    setStacLoading(true);
    try {
      const res = await searchSentinel1Stac(apiKey, 45, 8);
      setStacScenes(res.scenes);
      setStatusMsg(`Tìm thấy ${res.count} cảnh Sentinel-1 GRD trên Planetary Computer trong 45 ngày qua.`);
    } catch (err) {
      setStatusMsg(`Lỗi quét STAC Sentinel-1: ${(err as Error).message}`);
    } finally {
      setStacLoading(false);
    }
  };

  const handleIngestStac = async (itemId: string) => {
    setIngestingId(itemId);
    try {
      const res = await ingestSentinel1Stac(itemId, apiKey);
      setStatusMsg(
        `Đã nạp nóng cảnh ${res.ingested.label} (data_version v${res.data_version}). Lớp mới đã sẵn sàng trong tab Lớp & SAR.`
      );
      setStacScenes((prev) => prev.map((s) => (s.item_id === itemId ? { ...s, already_ingested: true } : s)));
      onRefreshMetadata?.();
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi nạp cảnh ${itemId}: ${(err as Error).message}`);
    } finally {
      setIngestingId(null);
    }
  };

  const handleClearTelemetry = async () => {
    try {
      await clearActiveDamTelemetry(apiKey);
      setStatusMsg("Đã đóng phiên xả đập Live — Cổng Cảnh báo Dân (/) đã quay về chế độ Theo dõi nền.");
      loadTelemetry();
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi đóng phiên xả đập: ${(err as Error).message}`);
    }
  };

  const handlePublishBulletin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prediction) {
      setStatusMsg("Chưa có kết quả mô phỏng kịch bản hiện tại — vui lòng đợi mô phỏng hoàn tất rồi phát hành.");
      return;
    }
    try {
      await createBulletin(
        {
          author: bAuthor,
          alert_level: prediction.alert_level,
          title: bTitle || `${prediction.alert_label_vi} — Q=${dischargeRate.toLocaleString("vi-VN")} m³/s`,
          message: bMsg || prediction.recommended_actions.join(" "),
          discharge_rate: dischargeRate,
          rainfall_24h: rainfall24h,
          tide_level: tideLevel,
          infra_state: infraState,
          culvert_alpha: prediction.effective_culvert_alpha,
          inundated_area_km2: prediction.inundated_area_km2,
          west_p95_delta_h_m: prediction.backwater_delta_H_p95_m,
          road_impassable_pct: prediction.road_impassable_pct,
        },
        apiKey
      );
      setBTitle("");
      setBMsg("");
      setStatusMsg("Đã phát hành và lưu bản tin chỉ huy vào cơ sở dữ liệu vận hành.");
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi phát hành bản tin: ${(err as Error).message}`);
    }
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createIncident({
        location_name: incLoc,
        latitude_deg: Number(incLat),
        longitude_deg: Number(incLon),
        category: incCat,
        severity: incSev,
        measured_depth_m: incDepth ? Number(incDepth) : null,
        reporter_name: incReporter,
        description: incDesc,
      });
      setIncLoc("");
      setIncDesc("");
      setStatusMsg("Đã ghi nhận sự cố hiện trường lên bản đồ WebGIS.");
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi gửi sự cố: ${(err as Error).message}`);
    }
  };

  const handleSaveSurvey = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateFieldSurvey(selectedCpId, {
        observed_chainage_km: svChainage || undefined,
        structure_type: svType || undefined,
        aperture_width_m: svWidth ? Number(svWidth) : undefined,
        barrel_count: svBarrels ? Number(svBarrels) : undefined,
        west_hwm_m: svWestHwm ? Number(svWestHwm) : undefined,
        east_hwm_m: svEastHwm ? Number(svEastHwm) : undefined,
        debris_blockage_pct: svBlockage ? Number(svBlockage) : undefined,
        surveyor_name: svSurveyor || undefined,
        notes: svNotes || undefined,
      }, apiKey);
      setStatusMsg(`Đã lưu số đo ${selectedCpId}; cần xác minh riêng trước khi sử dụng làm dữ liệu đã duyệt.`);
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi cập nhật khảo sát: ${(err as Error).message}`);
    }
  };

  const handleRunIncidentAiFilter = async () => {
    setAiFiltering(true);
    try {
      const res = await runIncidentAiFilter(apiKey, { only_unchecked: false });
      setStatusMsg(
        `AI Gemini đã kiểm tra ${res.scanned} báo cáo mở: ${res.valid_count} hợp lệ, ${res.spam_count} nghi rác` +
          (res.failed_count > 0 ? `, ${res.failed_count} chưa phân tích được.` : ".")
      );
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi kích hoạt AI lọc báo cáo rác: ${(err as Error).message}`);
    } finally {
      setAiFiltering(false);
    }
  };

  const handleResolveAllSpam = async () => {
    const spamOpen = incidents.filter((inc) => inc.status === "OPEN" && inc.ai_triage_status === "SPAM");
    if (spamOpen.length === 0) return;
    try {
      await Promise.all(spamOpen.map((inc) => updateIncidentStatus(inc.id, "RESOLVED", apiKey)));
      setStatusMsg(`Đã đóng ${spamOpen.length} báo cáo nghi rác.`);
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi đóng báo cáo rác: ${(err as Error).message}`);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print dialog-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ops-modal-title"
        className="dialog-sheet max-w-5xl"
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-[var(--line)]">
          <div>
            <h2 id="ops-modal-title" className="text-sm font-semibold text-slate-900 dark:text-white sm:text-base">
              Điều hành và khảo sát hiện trường
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Theo dõi lưu lượng xả, sự cố và các điểm khảo sát trên bản đồ.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <Shield className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>Mã chỉ huy</span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => onApiKeyChange(e.target.value)}
                autoComplete="off"
                className="w-28 rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-xs text-slate-900 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-100"
              />
            </label>
            <button
              type="button"
              title="Đóng (Esc)"
              autoFocus
              aria-label="Đóng cửa sổ điều hành"
              onClick={onClose}
              className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="ops-tabs">
          <button
            type="button"
            onClick={() => setTab("telemetry")}
            aria-pressed={tab === "telemetry"}
            className="tool-btn"
          >
            <Radio className="h-3.5 w-3.5" />
            <span className="tabular-nums">
              Lưu lượng xả{activeTelemetry ? " · Đang bật" : ""}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab("bulletins")}
            aria-pressed={tab === "bulletins"}
            className="tool-btn"
          >
            <Megaphone className="h-3.5 w-3.5" />
            <span className="tabular-nums">Bản tin ({bulletins.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("incidents")}
            aria-pressed={tab === "incidents"}
            className="tool-btn"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            <span className="tabular-nums">Sự cố ({incidents.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("surveys")}
            aria-pressed={tab === "surveys"}
            className="tool-btn"
          >
            <MapPin className="h-3.5 w-3.5" />
            <span className="tabular-nums">
              Khảo sát ({verifiedCount}/{fieldSurveys.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab("sar_stac")}
            aria-pressed={tab === "sar_stac"}
            className="tool-btn"
          >
            <Satellite className="h-3.5 w-3.5" />
            <span>Ảnh SAR (STAC)</span>
          </button>
        </div>

        {/* Compact Telegram Bot status strip */}
        {tgStatus && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-1.5 text-xs text-slate-700 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-2">
              <Send className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  tgStatus.running
                    ? "bg-emerald-500"
                    : tgStatus.configured
                      ? "bg-amber-500"
                      : "bg-slate-400"
                }`}
              />
              <span className="font-semibold">
                Telegram Bot:{" "}
                {tgStatus.running
                  ? `Online${tgStatus.bot_username ? ` (@${tgStatus.bot_username})` : ""}`
                  : tgStatus.configured
                    ? "Đang tắt / Chờ kết nối"
                    : "Chưa cấu hình token"}
              </span>
              {!tgStatus.running && tgStatus.configured && tgStatus.last_error && (
                <span
                  title={tgStatus.last_error}
                  className="max-w-[220px] truncate rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                >
                  {tgStatus.last_error}
                </span>
              )}
              {tgStatus.gemini_fallback_enabled && (
                <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                  Gemini AI
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 tabular-nums">
              <span>
                Đăng ký: <b>{tgStatus.active_subscribers}</b> hộ
                {tgStatus.top_areas.length > 0 && (
                  <span className="text-slate-500 dark:text-slate-400">
                    {" "}({tgStatus.top_areas.slice(0, 2).map((a) => `${a.location_name}: ${a.count}`).join(", ")})
                  </span>
                )}
              </span>
              {tgStatus.last_broadcast ? (
                <span className="text-slate-500 dark:text-slate-400">
                  Phát gần nhất: <b>{tgStatus.last_broadcast.sent_count}</b> tin ({tgStatus.last_broadcast.summary})
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">Chưa phát cảnh báo tự động</span>
              )}
            </div>
          </div>
        )}

        {/* Compact Zalo Bot status strip */}
        {zaloStatus && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-1.5 text-xs text-slate-700 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-2">
              <Send className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  zaloStatus.running
                    ? "bg-emerald-500"
                    : zaloStatus.configured
                      ? "bg-amber-500"
                      : "bg-slate-400"
                }`}
              />
              <span className="font-semibold">
                Zalo Bot:{" "}
                {zaloStatus.running
                  ? `Online${zaloStatus.bot_name || zaloStatus.bot_username ? ` (${zaloStatus.bot_name || zaloStatus.bot_username})` : ""}`
                  : zaloStatus.configured
                    ? "Đang tắt / Chờ kết nối"
                    : "Chưa cấu hình token"}
              </span>
              {!zaloStatus.running && zaloStatus.configured && zaloStatus.last_error && (
                <span
                  title={zaloStatus.last_error}
                  className="max-w-[220px] truncate rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                >
                  {zaloStatus.last_error}
                </span>
              )}
              {zaloStatus.gemini_fallback_enabled && (
                <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                  Gemini AI
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 tabular-nums">
              <span>
                Đăng ký: <b>{zaloStatus.active_subscribers}</b> hộ
                {zaloStatus.top_areas.length > 0 && (
                  <span className="text-slate-500 dark:text-slate-400">
                    {" "}({zaloStatus.top_areas.slice(0, 2).map((a) => `${a.location_name}: ${a.count}`).join(", ")})
                  </span>
                )}
              </span>
              {zaloStatus.last_broadcast ? (
                <span className="text-slate-500 dark:text-slate-400">
                  Phát gần nhất: <b>{zaloStatus.last_broadcast.sent_count}</b> tin ({zaloStatus.last_broadcast.summary})
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">Chưa phát cảnh báo tự động</span>
              )}
            </div>
          </div>
        )}

        {statusMsg && (
          <div className="border-b border-emerald-300 bg-emerald-50 px-4 py-1.5 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
            {statusMsg}
          </div>
        )}

        <div key={tab} className="flex-1 overflow-y-auto p-3 sm:p-4">
          {tab === "telemetry" && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      Dữ liệu xả đập trên bản đồ
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${
                        activeTelemetry
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                          : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {activeTelemetry ? `LIVE • Còn ${activeTelemetry.remaining_minutes}p` : "THEO DÕI NỀN"}
                    </span>
                  </div>
                  {activeTelemetry ? (
                    <div className="mt-2 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      <div>
                        Q xả chính thức: <b className="font-mono">{activeTelemetry.discharge_rate.toLocaleString("vi-VN")} m³/s</b>
                        {activeTelemetry.cung_son_level_m !== null && (
                          <span> • Mực nước Củng Sơn: <b className="font-mono">{activeTelemetry.cung_son_level_m.toFixed(2)} m</b></span>
                        )}
                      </div>
                      <div>Nguồn: {activeTelemetry.source_ref}</div>
                      <button
                        type="button"
                        onClick={handleClearTelemetry}
                        className="mt-2 rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300"
                      >
                        Kết thúc xả lũ / Đưa cổng Dân về Theo dõi nền
                      </button>
                    </div>
                  ) : (
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                      Chưa có thông số xả đập còn hiệu lực (TTL 6 giờ). Cổng Người dân (/) chỉ hiển thị mưa/triều 15 phút và báo ngập cộng đồng, không suy diễn bản đồ ngập từ GloFAS.
                    </p>
                  )}
                </div>

                <form
                  onSubmit={handleRecordTelemetry}
                  className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-[var(--line)] dark:bg-[var(--subtle)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-sky-700 dark:text-sky-300">
                      Nạp Số liệu Xả đập Chính thức (Yêu cầu Mã Chỉ huy)
                    </div>
                    <div className="flex items-center gap-1.5">
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-200">
                        <Upload className="h-3 w-3" />
                        <span>Nạp CSV/JSON</span>
                        <input
                          type="file"
                          accept=".csv,.json"
                          onChange={handleImportTelemetryFile}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Nguồn công khai sbh.vn cập nhật trễ theo ngày — vui lòng tự nhập theo Công điện EVN/PCTT hoặc nạp tệp CSV/JSON.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Lưu lượng xả (m³/s) *</span>
                      <input
                        type="number"
                        min={0}
                        max={20000}
                        step="10"
                        value={telDischarge}
                        onChange={(e) => setTelDischarge(e.target.value)}
                        className={`${inputCls} mt-0.5 font-mono`}
                        required
                      />
                    </label>
                    <label className="text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Mực nước Củng Sơn (m)</span>
                      <input
                        type="number"
                        step="0.01"
                        value={telCungSon}
                        onChange={(e) => setTelCungSon(e.target.value)}
                        placeholder="Tùy chọn"
                        className={`${inputCls} mt-0.5 font-mono`}
                      />
                    </label>
                    <label className="text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Ghi đè mưa 24h (mm)</span>
                      <input
                        type="number"
                        min={0}
                        max={600}
                        value={telRain}
                        onChange={(e) => setTelRain(e.target.value)}
                        placeholder="Để trống = lấy Open-Meteo"
                        className={`${inputCls} mt-0.5 font-mono`}
                      />
                    </label>
                    <label className="text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Ghi đè triều (m)</span>
                      <input
                        type="number"
                        min={0}
                        max={3}
                        step="0.05"
                        value={telTide}
                        onChange={(e) => setTelTide(e.target.value)}
                        placeholder="Để trống = lấy Marine API"
                        className={`${inputCls} mt-0.5 font-mono`}
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={telSourceRef}
                      onChange={(e) => setTelSourceRef(e.target.value)}
                      placeholder="Số công điện / Nguồn"
                      className={`${inputCls} col-span-2`}
                      required
                    />
                    <input
                      type="number"
                      min={0.5}
                      max={24}
                      step="0.5"
                      value={telTtlHours}
                      onChange={(e) => setTelTtlHours(e.target.value)}
                      title="Thời gian hiệu lực (giờ)"
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={telOperator}
                      onChange={(e) => setTelOperator(e.target.value)}
                      placeholder="Đơn vị trực ban"
                      className={inputCls}
                      required
                    />
                    <input
                      type="text"
                      value={telNotes}
                      onChange={(e) => setTelNotes(e.target.value)}
                      placeholder="Ghi chú cửa xả"
                      className={inputCls}
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={fieldCulvertReady && telUseFieldCulverts}
                      onChange={(e) => setTelUseFieldCulverts(e.target.checked)}
                      disabled={!fieldCulvertReady}
                      className="accent-emerald-600"
                    />
                    <span>
                      Áp dụng dữ liệu cống thực địa (
                      {fieldCalibration && fieldCulvertReady
                        ? `${fieldCalibration.n_verified_culverts} điểm có dữ liệu cống xác minh`
                        : "chưa có dữ liệu cống xác minh"}
                      )
                    </span>
                  </label>
                  <button
                    type="submit"
                    className="flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
                  >
                    <Radio className="h-3.5 w-3.5" />
                    Kích hoạt Dự báo Live Tầng 2 (TTL {telTtlHours}h)
                  </button>
                </form>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Nhật ký Số liệu Xả đập Tầng 2
                </div>
                {telemetryHistory.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-500 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-400">
                    Chưa có bản ghi xả đập Tầng 2 nào.
                  </div>
                ) : (
                  telemetryHistory.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-lg border p-2.5 text-xs ${
                        item.is_active
                          ? "border-emerald-300 bg-emerald-50/70 dark:border-emerald-500/40 dark:bg-emerald-950/20"
                          : "border-slate-200 bg-slate-50/60 dark:border-[var(--line)] dark:bg-[var(--subtle)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          Q = {item.discharge_rate.toLocaleString("vi-VN")} m³/s
                        </span>
                        <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
                          {item.is_active ? `Còn ${item.remaining_minutes}p` : item.is_expired ? "Hết hạn TTL" : "Đã đóng"}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-slate-700 dark:text-slate-300">{item.source_ref}</div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {item.operator} • {new Date(item.recorded_at).toLocaleString("vi-VN")}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === "bulletins" && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                  <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                    Khuyến nghị Ứng phó Tự động cho Kịch bản Hiện tại
                  </div>
                  <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-white">
                    {prediction?.alert_label_vi}
                  </div>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                    {prediction?.recommended_actions.map((act, i) => (
                      <li key={i}>{act}</li>
                    ))}
                  </ul>
                </div>

                <form
                  onSubmit={handlePublishBulletin}
                  className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-[var(--line)] dark:bg-[var(--subtle)]"
                >
                  <div className="text-xs font-semibold text-sky-700 dark:text-sky-300">
                    Phát hành Bản tin Chỉ huy Mới (Yêu cầu Mã Chỉ huy)
                  </div>
                  <input
                    type="text"
                    value={bAuthor}
                    onChange={(e) => setBAuthor(e.target.value)}
                    placeholder="Đơn vị / Người phát hành"
                    className={inputCls}
                    required
                  />
                  <input
                    type="text"
                    value={bTitle}
                    onChange={(e) => setBTitle(e.target.value)}
                    placeholder="Tiêu đề bản tin (để trống để tự sinh theo kịch bản)"
                    className={inputCls}
                  />
                  <textarea
                    rows={3}
                    value={bMsg}
                    onChange={(e) => setBMsg(e.target.value)}
                    placeholder="Nội dung chỉ đạo cụ thể (để trống để lấy danh sách khuyến nghị tự động)"
                    className={inputCls}
                  />
                  <button
                    type="submit"
                    className="flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Phát hành &amp; Lưu Bản tin
                  </button>
                </form>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Lịch sử Bản tin Chỉ huy Đã phát hành
                </div>
                {bulletins.map((b) => (
                  <div
                    key={b.id}
                    className={`rounded-lg border p-2.5 text-xs ${
                      b.is_active
                        ? "border-rose-300 bg-rose-50/70 dark:border-rose-500/45 dark:bg-rose-950/20"
                        : "border-slate-200 bg-slate-50/60 dark:border-[var(--line)] dark:bg-[var(--subtle)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{b.title}</span>
                      {b.is_active && (
                        <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                          HIỆN HÀNH
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      {b.author} • {new Date(b.created_at).toLocaleString("vi-VN")} • Q={b.discharge_rate} m³/s • Ngập{" "}
                      {b.inundated_area_km2} km²
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">{b.message}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "incidents" && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <form
                onSubmit={handleCreateIncident}
                className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-[var(--line)] dark:bg-[var(--subtle)]"
              >
                <div className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                  Gửi Báo cáo Ngập / Tắc cống / Sạt lở Hiện trường
                </div>
                <input
                  type="text"
                  value={incLoc}
                  onChange={(e) => setIncLoc(e.target.value)}
                  placeholder="Tên địa điểm / Thôn / Lý trình Km (VD: Xã Hòa Thịnh Km1312)"
                  className={inputCls}
                  required
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.00001"
                    value={incLat}
                    onChange={(e) => setIncLat(e.target.value)}
                    placeholder="Vĩ độ (Lat)"
                    className={`${inputCls} font-mono tabular-nums`}
                    required
                  />
                  <input
                    type="number"
                    step="0.00001"
                    value={incLon}
                    onChange={(e) => setIncLon(e.target.value)}
                    placeholder="Kinh độ (Lon)"
                    className={`${inputCls} font-mono tabular-nums`}
                    required
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={incCat}
                    onChange={(e) => setIncCat(e.target.value as FloodIncident["category"])}
                    className={selectCls}
                  >
                    <option value="FLOOD_DEPTH">Ngập sâu</option>
                    <option value="CULVERT_CLOGGING">Tắc cống</option>
                    <option value="ROAD_CUTOFF">Cắt đường</option>
                    <option value="SLOPE_EMBANKMENT_DAMAGE">Sạt lở / Nứt nền</option>
                  </select>
                  <select
                    value={incSev}
                    onChange={(e) => setIncSev(e.target.value as FloodIncident["severity"])}
                    className={selectCls}
                  >
                    <option value="INFO">Theo dõi</option>
                    <option value="WARNING">Cảnh báo</option>
                    <option value="CRITICAL">Khẩn cấp</option>
                  </select>
                  <input
                    type="number"
                    step="0.05"
                    value={incDepth}
                    onChange={(e) => setIncDepth(e.target.value)}
                    placeholder="Độ sâu (m)"
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <input
                  type="text"
                  value={incReporter}
                  onChange={(e) => setIncReporter(e.target.value)}
                  placeholder="Người / Đơn vị báo cáo"
                  className={inputCls}
                  required
                />
                <textarea
                  rows={3}
                  value={incDesc}
                  onChange={(e) => setIncDesc(e.target.value)}
                  placeholder="Mô tả chi tiết tình trạng ngập, tắc rác cống hoặc hư hỏng hạ tầng..."
                  className={inputCls}
                  required
                />
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Gửi Báo cáo Lên Bản đồ
                </button>
              </form>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Danh sách Sự cố Đã ghi nhận
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleRunIncidentAiFilter}
                      disabled={aiFiltering || !apiKey}
                      title={!apiKey ? "Nhập Mã Chỉ huy ở góc trên phải để bật AI lọc rác" : "Kích hoạt Gemini AI phân loại báo cáo hợp lệ / rác"}
                      className="inline-flex items-center gap-1 rounded bg-sky-700 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-sky-600 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{aiFiltering ? "Đang lọc AI..." : "Kích hoạt AI lọc báo cáo rác"}</span>
                    </button>
                    {incidents.some((inc) => inc.status === "OPEN" && inc.ai_triage_status === "SPAM") && (
                      <button
                        type="button"
                        onClick={handleResolveAllSpam}
                        disabled={!apiKey}
                        className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Đóng tất cả nghi rác</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ["ALL", `Tất cả (${incidents.length})`],
                      ["UNCHECKED", `Chưa lọc (${incidents.filter((i) => (i.ai_triage_status ?? "UNCHECKED") === "UNCHECKED").length})`],
                      ["VALID", `Hợp lệ (${incidents.filter((i) => i.ai_triage_status === "VALID").length})`],
                      ["SPAM", `Nghi rác (${incidents.filter((i) => i.ai_triage_status === "SPAM").length})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={aiFilterView === key}
                      onClick={() => setAiFilterView(key)}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        aiFilterView === key
                          ? "bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900"
                          : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-300"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {incidents
                  .filter((inc) =>
                    aiFilterView === "ALL" ? true : (inc.ai_triage_status ?? "UNCHECKED") === aiFilterView
                  )
                  .map((inc) => (
                  <div
                    key={inc.id}
                    className={`rounded-lg border p-2.5 text-xs ${
                      inc.ai_triage_status === "SPAM"
                        ? "border-rose-300/80 bg-rose-50/50 dark:border-rose-500/35 dark:bg-rose-950/15"
                        : "border-slate-200 bg-slate-50/80 dark:border-[var(--line)] dark:bg-[var(--subtle)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{inc.location_name}</span>
                      <div className="flex items-center gap-1">
                        {inc.ai_triage_status === "VALID" && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">
                            AI: HỢP LỆ
                          </span>
                        )}
                        {inc.ai_triage_status === "SPAM" && (
                          <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-200">
                            AI: NGHI RÁC
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${
                            inc.status === "OPEN"
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                              : inc.status === "VERIFIED"
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                                : "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300"
                          }`}
                        >
                          {inc.status}
                        </span>
                      </div>
                    </div>
                    <div className="mt-0.5 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      {inc.latitude_deg.toFixed(4)}°N, {inc.longitude_deg.toFixed(4)}°E • {inc.category} • {inc.severity}
                      {inc.measured_depth_m !== null ? ` • Sâu ${inc.measured_depth_m}m` : ""}
                    </div>
                    <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">{inc.description}</p>
                    {inc.ai_triage_reason && (
                      <p className="mt-1 flex items-start gap-1.5 rounded border border-[var(--line)] bg-[var(--subtle)] px-2 py-1 text-[11px] text-[var(--popup-text)]">
                        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                        <span>{inc.ai_triage_reason}</span>
                      </p>
                    )}
                    {inc.photo_url && (
                      <a href={inc.photo_url} target="_blank" rel="noreferrer" className="mt-1.5 inline-block">
                        <img
                          src={inc.photo_url}
                          alt={`Ảnh hiện trường ${inc.location_name}`}
                          className="max-h-36 rounded border border-slate-200 object-cover dark:border-[var(--line)]"
                        />
                      </a>
                    )}
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400">Báo cáo: {inc.reporter_name}</span>
                      <div className="flex gap-1">
                        {inc.status !== "VERIFIED" && (
                          <button
                            type="button"
                            onClick={() =>
                              updateIncidentStatus(inc.id, "VERIFIED", apiKey)
                                .then(onRefreshOps)
                                .catch((e) => setStatusMsg(e.message))
                            }
                            className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/20 dark:text-emerald-300 dark:hover:bg-emerald-500/30"
                          >
                            Xác minh
                          </button>
                        )}
                        {inc.status !== "RESOLVED" && (
                          <button
                            type="button"
                            onClick={() =>
                              updateIncidentStatus(inc.id, "RESOLVED", apiKey)
                                .then(onRefreshOps)
                                .catch((e) => setStatusMsg(e.message))
                            }
                            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                          >
                            Đóng sự cố
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "surveys" && (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded-lg border border-amber-400/70 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <span className="font-semibold">Cảnh báo hệ cao độ (Hòn Dấu ↔ EGM2008): </span>
                  Dấu lũ HWM bắt buộc đo theo <b>chiều sâu trên mặt đất tại chỗ</b> hoặc đo cặp chênh mực nước{" "}
                  <b>Tây − Đông</b> qua cùng một công trình. Tuyệt đối <b>không</b> lấy mực nước Hòn Dấu trừ trực tiếp
                  vào DEM Copernicus (EGM2008) để tránh sai số hệ quy chiếu.
                </div>
              </div>
              {fieldCalibration && (
                <div className="rounded-lg border border-amber-300/70 bg-amber-50/70 p-2.5 text-xs dark:border-amber-500/30 dark:bg-amber-950/20">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-amber-900 dark:text-amber-200">
                    <span>Đối soát Mô hình vs. HWM &amp; Khẩu độ Thực địa (FIELD_VERIFIED)</span>
                    <span className="font-mono text-xs">
                      {fieldCalibration.n_verified_surveys}/{fieldCalibration.total_checkpoints} điểm VERIFIED
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-3 font-mono text-xs text-slate-700 dark:text-slate-300">
                    <span>
                      α 4 phân đoạn: [{fieldCalibration.seg_alphas.map((a) => `${(a * 100).toFixed(1)}%`).join(", ")}]
                    </span>
                    <span>
                      MAE: {fieldCalibration.mae_m !== null ? `${fieldCalibration.mae_m.toFixed(3)} m` : "—"}
                    </span>
                    <span>
                      RMSE: {fieldCalibration.rmse_m !== null ? `${fieldCalibration.rmse_m.toFixed(3)} m` : "—"}
                    </span>
                    <span>
                      Bias: {fieldCalibration.mean_bias_m !== null ? `${fieldCalibration.mean_bias_m >= 0 ? "+" : ""}${fieldCalibration.mean_bias_m.toFixed(3)} m` : "—"}
                    </span>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-700 dark:text-slate-300">
                  Cập nhật số đo thực địa HWM (Phương án A) cho{" "}
                  <b className="font-mono tabular-nums">{fieldSurveys.length}</b> điểm khảo sát dọc tuyến CT.01 (12 ưu
                  tiên + 4 đối chứng).
                </div>
                <a
                  href="/api/ops/field-surveys/export.csv"
                  download
                  className="flex items-center gap-1.5 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-200 dark:hover:bg-emerald-500/30"
                >
                  <Download className="h-3.5 w-3.5" />
                  Tải CSV Chuẩn Khảo sát
                </a>
              </div>

              <form
                onSubmit={handleSaveSurvey}
                className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-[var(--line)] dark:bg-[var(--subtle)] sm:grid-cols-4"
              >
                <select
                  value={selectedCpId}
                  onChange={(e) => setSelectedCpId(e.target.value)}
                  className={`${selectCls} font-mono`}
                >
                  {fieldSurveys.map((s) => (
                    <option key={s.checkpoint_id} value={s.checkpoint_id}>
                      {s.checkpoint_id} ({s.corridor_zone})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={svChainage}
                  onChange={(e) => setSvChainage(e.target.value)}
                  placeholder="Lý trình (VD: Km1312+466)"
                  className={inputCls}
                />
                <input
                  type="text"
                  value={svType}
                  onChange={(e) => setSvType(e.target.value)}
                  placeholder="Loại cống (Hộp/Tròn/Cầu)"
                  className={inputCls}
                />
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={svWidth}
                  onChange={(e) => setSvWidth(e.target.value)}
                  placeholder="Rộng cửa cống (m)"
                  className={`${inputCls} font-mono tabular-nums`}
                />
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={svBarrels}
                  onChange={(e) => setSvBarrels(e.target.value)}
                  placeholder="Số khoang"
                  className={`${inputCls} font-mono tabular-nums`}
                />
                <input
                  type="number"
                  step="0.01"
                  value={svBlockage}
                  onChange={(e) => setSvBlockage(e.target.value)}
                  placeholder="% Tắc rác/bùn"
                  className={`${inputCls} font-mono tabular-nums`}
                />
                <input
                  type="number"
                  step="0.01"
                  value={svWestHwm}
                  onChange={(e) => setSvWestHwm(e.target.value)}
                  placeholder="HWM Tây (m)"
                  className={`${inputCls} font-mono tabular-nums`}
                />
                <input
                  type="number"
                  step="0.01"
                  value={svEastHwm}
                  onChange={(e) => setSvEastHwm(e.target.value)}
                  placeholder="HWM Đông (m)"
                  className={`${inputCls} font-mono tabular-nums`}
                />
                <input
                  type="text"
                  value={svSurveyor}
                  onChange={(e) => setSvSurveyor(e.target.value)}
                  placeholder="Người đo"
                  className={inputCls}
                />
                <button
                  type="submit"
                  className="flex items-center justify-center gap-1 rounded bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400"
                >
                  <ClipboardCheck className="h-3.5 w-3.5" />
                  Lưu Số đo
                </button>
                <input
                  type="text"
                  value={svNotes}
                  onChange={(e) => setSvNotes(e.target.value)}
                  placeholder="Ghi chú hiện trường / Mã ảnh"
                  className={`${inputCls} col-span-2 sm:col-span-4`}
                />
              </form>

              <div className="flex flex-wrap gap-2">
                <input value={reviewerName} onChange={(e) => setReviewerName(e.target.value)} placeholder="Tên người duyệt số đo" className={`${inputCls} min-w-[200px] flex-1 sm:w-auto`} />
                <button type="button" disabled={!apiKey || reviewerName.trim().length < 2}
                  className="shrink-0 rounded bg-emerald-700 px-3 py-2 text-xs text-white disabled:opacity-50"
                  onClick={() => verifyFieldSurvey(selectedCpId, reviewerName, apiKey)
                    .then(() => { setStatusMsg(`Đã xác minh ${selectedCpId}; lịch sử duyệt đã được lưu.`); onRefreshOps(); })
                    .catch((err: Error) => setStatusMsg(err.message))}>
                  Xác minh số đo đã lưu tại {selectedCpId}
                </button>
              </div>
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[var(--line)]">
                <table className="w-full min-w-xl text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-100 text-slate-600 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-400">
                    <tr>
                      <th className="px-2.5 py-1.5 font-semibold">Điểm GPS</th>
                      <th className="font-semibold">Phân vùng</th>
                      <th className="text-right font-semibold">DEM</th>
                      <th className="text-right font-semibold">ΔH Mô hình</th>
                      <th className="text-right font-semibold">ΔH Thực đo</th>
                      <th className="pl-2 font-semibold">Công trình</th>
                      <th className="pr-2.5 text-right font-semibold">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white dark:divide-[#1E293B] dark:bg-[var(--subtle)]">
                    {fieldSurveys.map((s) => (
                      <tr key={s.checkpoint_id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                        <td className="px-2.5 py-1.5 font-mono font-semibold text-amber-700 dark:text-amber-300">
                          {s.checkpoint_id}
                        </td>
                        <td className="text-slate-700 dark:text-slate-300">{s.corridor_zone}</td>
                        <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {s.dem_elev_m.toFixed(2)}m
                        </td>
                        <td className="text-right font-mono tabular-nums text-rose-700 dark:text-rose-300">
                          +{s.modeled_delta_h_m.toFixed(3)}m
                        </td>
                        <td className="text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                          {s.observed_delta_h_m !== null
                            ? `${s.observed_delta_h_m >= 0 ? "+" : ""}${s.observed_delta_h_m.toFixed(3)}m`
                            : "—"}
                        </td>
                        <td className="pl-2 text-slate-700 dark:text-slate-300">{s.structure_type || "—"}</td>
                        <td className="pr-2.5 text-right">
                          {s.survey_status === "VERIFIED" ? (
                            <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/20 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" /> ĐÃ ĐO
                            </span>
                          ) : (
                            <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-600 dark:border-[var(--line)] dark:bg-slate-800 dark:text-slate-400">
                              CHỜ ĐO
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === "sar_stac" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                <div>
                  <div className="text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                    Quét &amp; Nạp nóng Ảnh Sentinel-1 Mới (Microsoft Planetary Computer STAC)
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    Tìm cảnh Sentinel-1 GRD mới qua hạ du Sông Ba Hạ, xử lý lọc Lee + tách ngưỡng Otsu và nạp nóng vào danh mục SAR của /dss (không cần build lại).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSearchStac}
                  disabled={stacLoading || !apiKey}
                  className="flex items-center gap-1.5 rounded bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-cyan-500 disabled:opacity-50"
                >
                  <Satellite className="h-3.5 w-3.5" />
                  {stacLoading ? "Đang quét STAC..." : "Quét Sentinel-1 (45 ngày)"}
                </button>
              </div>

              {stacScenes.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 text-xs text-slate-500 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-400">
                  Nhập Mã Chỉ huy ở góc trên phải rồi bấm <b>Quét Sentinel-1 (45 ngày)</b> để liệt kê các cảnh vệ tinh mới nhất.
                </div>
              ) : (
                <div className="space-y-2">
                  {stacScenes.map((sc) => (
                    <div
                      key={sc.item_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-[var(--line)] dark:bg-[var(--subtle)]"
                    >
                      <div>
                        <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                          {sc.item_id}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                          {sc.datetime} • {sc.platform.toUpperCase()} • Orbit {sc.relative_orbit ?? "—"} ({sc.orbit_state || "—"}) • VV/VH:{" "}
                          {sc.has_vv_vh ? "Đầy đủ" : "Thiếu kênh"}
                        </div>
                      </div>
                      {sc.already_ingested ? (
                        <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 font-mono text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/20 dark:text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" /> ĐÃ NẠP
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={ingestingId !== null || !apiKey}
                          onClick={() => handleIngestStac(sc.item_id)}
                          className="rounded bg-sky-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
                        >
                          {ingestingId === sc.item_id ? "Đang xử lý COG..." : "Nạp & Tách ngập"}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
