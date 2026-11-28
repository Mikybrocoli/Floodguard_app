import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, Download, Plus, Shield, X } from "lucide-react";
import { createBulletin, createIncident, updateFieldSurvey, updateIncidentStatus } from "../services/api";
import type {
  FieldSurveyRecord,
  FloodIncident,
  OperationalBulletin,
  PredictFloodResponse,
} from "../types/flood";

interface Props {
  open: boolean;
  initialTab?: "bulletins" | "incidents" | "surveys";
  prefillLatLon?: { lat: number; lon: number } | null;
  prediction: PredictFloodResponse | null;
  dischargeRate: number;
  rainfall24h: number;
  tideLevel: number;
  infraState: "S0" | "S1" | "S2";
  culvertAlpha: number;
  fieldSurveys: FieldSurveyRecord[];
  incidents: FloodIncident[];
  bulletins: OperationalBulletin[];
  onClose: () => void;
  onRefreshOps: () => void;
}

export function OpsCenterModal({
  open,
  initialTab = "bulletins",
  prefillLatLon,
  prediction,
  dischargeRate,
  rainfall24h,
  tideLevel,
  infraState,
  culvertAlpha,
  fieldSurveys,
  incidents,
  bulletins,
  onClose,
  onRefreshOps,
}: Props) {
  const [tab, setTab] = useState<"bulletins" | "incidents" | "surveys">(initialTab);
  const [apiKey, setApiKey] = useState<string>("baha-ops-2026");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Bulletin form state
  const [bAuthor, setBAuthor] = useState("Trực ban Chỉ huy PCTT");
  const [bTitle, setBTitle] = useState("");
  const [bMsg, setBMsg] = useState("");

  // Incident form state
  const [incLoc, setIncLoc] = useState("");
  const [incLat, setIncLat] = useState(prefillLatLon ? String(prefillLatLon.lat) : "13.0004");
  const [incLon, setIncLon] = useState(prefillLatLon ? String(prefillLatLon.lon) : "109.2938");
  const [incCat, setIncCat] = useState<FloodIncident["category"]>("FLOOD_DEPTH");
  const [incSev, setIncSev] = useState<FloodIncident["severity"]>("WARNING");
  const [incDepth, setIncDepth] = useState("0.45");
  const [incReporter, setIncReporter] = useState("Tổ công tác hiện trường");
  const [incDesc, setIncDesc] = useState("");

  // Field survey edit state
  const [selectedCpId, setSelectedCpId] = useState<string>(fieldSurveys[0]?.checkpoint_id ?? "CT01-CP-07");
  const [svChainage, setSvChainage] = useState("");
  const [svType, setSvType] = useState("Cống hộp BTCT");
  const [svWestHwm, setSvWestHwm] = useState("");
  const [svEastHwm, setSvEastHwm] = useState("");
  const [svBlockage, setSvBlockage] = useState("");
  const [svSurveyor, setSvSurveyor] = useState("");
  const [svNotes, setSvNotes] = useState("");

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      if (prefillLatLon) {
        setIncLat(String(prefillLatLon.lat));
        setIncLon(String(prefillLatLon.lon));
      }
    }
  }, [open, initialTab, prefillLatLon]);

  if (!open) return null;

  const handlePublishBulletin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prediction) return;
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
          culvert_alpha: culvertAlpha,
          inundated_area_km2: prediction.inundated_area_km2,
          west_p95_delta_h_m: prediction.backwater_delta_H_p95_m,
          road_impassable_pct: prediction.road_impassable_pct,
        },
        apiKey
      );
      setBTitle("");
      setBMsg("");
      setStatusMsg("Đã phát hành bản tin cảnh báo chỉ huy thành công.");
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi phát hành bản tin: ${(err as Error).message}`);
    }
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createIncident({
        location_name: incLoc || "Điểm ghi nhận hiện trường",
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
      setStatusMsg("Đã ghi nhận báo cáo sự cố hiện trường lên bản đồ.");
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi gửi báo cáo: ${(err as Error).message}`);
    }
  };

  const handleSaveSurvey = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateFieldSurvey(selectedCpId, {
        observed_chainage_km: svChainage || undefined,
        structure_type: svType || undefined,
        west_hwm_m: svWestHwm ? Number(svWestHwm) : undefined,
        east_hwm_m: svEastHwm ? Number(svEastHwm) : undefined,
        debris_blockage_pct: svBlockage ? Number(svBlockage) : undefined,
        surveyor_name: svSurveyor || undefined,
        notes: svNotes || undefined,
      });
      setStatusMsg(`Đã cập nhật số đo thực địa cho điểm ${selectedCpId}.`);
      onRefreshOps();
    } catch (err) {
      setStatusMsg(`Lỗi cập nhật khảo sát: ${(err as Error).message}`);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-white sm:text-base">
              Trung tâm Điều hành Thực tế, Cảnh báo &amp; Sổ tay Khảo sát Hiện trường
            </h2>
            <p className="text-[11px] text-slate-400">
              Lưu trữ bền vững trên SQLite WAL • Đồng bộ trực tiếp lên bản đồ WebGIS
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[10.5px] text-slate-300">
              <Shield className="h-3.5 w-3.5 text-amber-400" />
              <span>Mã Chỉ huy:</span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs text-slate-100"
              />
            </label>
            <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex gap-1 border-b border-slate-800 bg-slate-950/50 px-4 py-2">
          <button
            type="button"
            onClick={() => setTab("bulletins")}
            className={`rounded-md px-3 py-1 text-xs font-semibold ${
              tab === "bulletins" ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            📢 Bản tin Cảnh báo ({bulletins.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("incidents")}
            className={`rounded-md px-3 py-1 text-xs font-semibold ${
              tab === "incidents" ? "bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            🚨 Sự cố Hiện trường ({incidents.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("surveys")}
            className={`rounded-md px-3 py-1 text-xs font-semibold ${
              tab === "surveys" ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            📍 12 Điểm Khảo sát HWM &amp; Cống ({fieldSurveys.filter((f) => f.survey_status === "VERIFIED").length}/{fieldSurveys.length})
          </button>
        </div>

        {statusMsg && (
          <div className="border-b border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-xs text-emerald-200">
            {statusMsg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4">
          {tab === "bulletins" && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-3">
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                  <div className="text-xs font-bold text-amber-300">Khuyến nghị Ứng phó Tự động cho Kịch bản Hiện tại</div>
                  <div className="mt-1 text-[11px] font-semibold text-white">{prediction?.alert_label_vi}</div>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-slate-300">
                    {prediction?.recommended_actions.map((act, i) => (
                      <li key={i}>{act}</li>
                    ))}
                  </ul>
                </div>

                <form onSubmit={handlePublishBulletin} className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                  <div className="text-xs font-bold text-sky-300">Phát hành Bản tin Chỉ huy Mới (Yêu cầu Mã Chỉ huy)</div>
                  <input
                    type="text"
                    value={bAuthor}
                    onChange={(e) => setBAuthor(e.target.value)}
                    placeholder="Đơn vị / Người phát hành"
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                    required
                  />
                  <input
                    type="text"
                    value={bTitle}
                    onChange={(e) => setBTitle(e.target.value)}
                    placeholder="Tiêu đề bản tin (để trống để tự sinh theo kịch bản)"
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                  <textarea
                    rows={3}
                    value={bMsg}
                    onChange={(e) => setBMsg(e.target.value)}
                    placeholder="Nội dung chỉ đạo cụ thể (để trống để lấy danh sách khuyến nghị tự động)"
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                  <button
                    type="submit"
                    className="flex items-center gap-1.5 rounded bg-sky-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-sky-400"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Phát hành &amp; Lưu Bản tin
                  </button>
                </form>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-200">Lịch sử Bản tin Chỉ huy Đã phát hành</div>
                {bulletins.map((b) => (
                  <div key={b.id} className={`rounded-lg border p-2.5 text-xs ${b.is_active ? "border-rose-500/50 bg-rose-950/20" : "border-slate-800 bg-slate-950/60"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{b.title}</span>
                      {b.is_active && <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-bold text-rose-300">HIỆN HÀNH</span>}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      {b.author} • {new Date(b.created_at).toLocaleString("vi-VN")} • Q={b.discharge_rate} m³/s • Ngập {b.inundated_area_km2} km²
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">{b.message}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "incidents" && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <form onSubmit={handleCreateIncident} className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                <div className="text-xs font-bold text-rose-300">Gửi Báo cáo Ngập / Tắc cống / Sạt lở Hiện trường</div>
                <input
                  type="text"
                  value={incLoc}
                  onChange={(e) => setIncLoc(e.target.value)}
                  placeholder="Tên địa điểm / Thôn / Lý trình Km (VD: Xã Hòa Thịnh Km1312)"
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  required
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.00001"
                    value={incLat}
                    onChange={(e) => setIncLat(e.target.value)}
                    placeholder="Vĩ độ (Lat)"
                    className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                    required
                  />
                  <input
                    type="number"
                    step="0.00001"
                    value={incLon}
                    onChange={(e) => setIncLon(e.target.value)}
                    placeholder="Kinh độ (Lon)"
                    className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                    required
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={incCat}
                    onChange={(e) => setIncCat(e.target.value as FloodIncident["category"])}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                  >
                    <option value="FLOOD_DEPTH">Ngập sâu</option>
                    <option value="CULVERT_CLOGGING">Tắc cống</option>
                    <option value="ROAD_CUTOFF">Cắt đường</option>
                    <option value="SLOPE_EMBANKMENT_DAMAGE">Sạt lở / Nứt nền</option>
                  </select>
                  <select
                    value={incSev}
                    onChange={(e) => setIncSev(e.target.value as FloodIncident["severity"])}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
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
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                  />
                </div>
                <input
                  type="text"
                  value={incReporter}
                  onChange={(e) => setIncReporter(e.target.value)}
                  placeholder="Người / Đơn vị báo cáo"
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  required
                />
                <textarea
                  rows={3}
                  value={incDesc}
                  onChange={(e) => setIncDesc(e.target.value)}
                  placeholder="Mô tả chi tiết tình trạng ngập, tắc rác cống hoặc hư hỏng hạ tầng..."
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  required
                />
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded bg-rose-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-400"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Gửi Báo cáo Lên Bản đồ
                </button>
              </form>

              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-200">Danh sách Sự cố Đã ghi nhận</div>
                {incidents.map((inc) => (
                  <div key={inc.id} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-100">{inc.location_name}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                          inc.status === "OPEN"
                            ? "bg-amber-500/20 text-amber-300"
                            : inc.status === "VERIFIED"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-slate-700 text-slate-300"
                        }`}
                      >
                        {inc.status}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      {inc.latitude_deg.toFixed(4)}°N, {inc.longitude_deg.toFixed(4)}°E • {inc.category} • {inc.severity}
                      {inc.measured_depth_m !== null ? ` • Sâu ${inc.measured_depth_m}m` : ""}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-300">{inc.description}</p>
                    <div className="mt-2 flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">Báo cáo: {inc.reporter_name}</span>
                      <div className="flex gap-1">
                        {inc.status !== "VERIFIED" && (
                          <button
                            type="button"
                            onClick={() => updateIncidentStatus(inc.id, "VERIFIED", apiKey).then(onRefreshOps).catch((e) => setStatusMsg(e.message))}
                            className="rounded bg-emerald-500/20 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/30"
                          >
                            Xác minh
                          </button>
                        )}
                        {inc.status !== "RESOLVED" && (
                          <button
                            type="button"
                            onClick={() => updateIncidentStatus(inc.id, "RESOLVED", apiKey).then(onRefreshOps).catch((e) => setStatusMsg(e.message))}
                            className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-300">
                  Cập nhật số đo thực địa HWM (Phương án A) trực tiếp cho 12 điểm cống trọng yếu CT.01
                </div>
                <a
                  href="/api/ops/field-surveys/export.csv"
                  download
                  className="flex items-center gap-1.5 rounded bg-emerald-500/20 px-2.5 py-1 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30"
                >
                  <Download className="h-3.5 w-3.5" />
                  Tải CSV Chuẩn Khảo sát
                </a>
              </div>

              <form onSubmit={handleSaveSurvey} className="grid grid-cols-2 gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3 sm:grid-cols-4">
                <select
                  value={selectedCpId}
                  onChange={(e) => setSelectedCpId(e.target.value)}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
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
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={svType}
                  onChange={(e) => setSvType(e.target.value)}
                  placeholder="Loại cống (Hộp/Tròn/Cầu)"
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                />
                <input
                  type="number"
                  step="0.01"
                  value={svBlockage}
                  onChange={(e) => setSvBlockage(e.target.value)}
                  placeholder="% Tắc rác/bùn"
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                />
                <input
                  type="number"
                  step="0.01"
                  value={svWestHwm}
                  onChange={(e) => setSvWestHwm(e.target.value)}
                  placeholder="HWM Tây (m)"
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                />
                <input
                  type="number"
                  step="0.01"
                  value={svEastHwm}
                  onChange={(e) => setSvEastHwm(e.target.value)}
                  placeholder="HWM Đông (m)"
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={svSurveyor}
                  onChange={(e) => setSvSurveyor(e.target.value)}
                  placeholder="Người đo"
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                />
                <button
                  type="submit"
                  className="flex items-center justify-center gap-1 rounded bg-amber-500 px-2.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
                >
                  <ClipboardCheck className="h-3.5 w-3.5" />
                  Lưu Số đo
                </button>
                <input
                  type="text"
                  value={svNotes}
                  onChange={(e) => setSvNotes(e.target.value)}
                  placeholder="Ghi chú hiện trường / Mã ảnh"
                  className="col-span-2 rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 sm:col-span-4"
                />
              </form>

              <div className="overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-slate-800 bg-slate-950 text-slate-400">
                    <tr>
                      <th className="px-2.5 py-1.5">Điểm GPS</th>
                      <th>Phân vùng</th>
                      <th className="text-right">DEM</th>
                      <th className="text-right">ΔH Mô hình</th>
                      <th className="text-right">ΔH Thực đo</th>
                      <th>Công trình</th>
                      <th className="text-right">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 bg-slate-900/50">
                    {fieldSurveys.map((s) => (
                      <tr key={s.checkpoint_id}>
                        <td className="px-2.5 py-1.5 font-bold text-amber-300">{s.checkpoint_id}</td>
                        <td className="text-slate-300">{s.corridor_zone}</td>
                        <td className="text-right tabular-nums text-slate-300">{s.dem_elev_m.toFixed(2)}m</td>
                        <td className="text-right tabular-nums text-rose-300">+{s.modeled_delta_h_m.toFixed(3)}m</td>
                        <td className="text-right font-bold tabular-nums text-emerald-300">
                          {s.observed_delta_h_m !== null ? `${s.observed_delta_h_m >= 0 ? "+" : ""}${s.observed_delta_h_m.toFixed(3)}m` : "—"}
                        </td>
                        <td className="text-slate-300">{s.structure_type || "—"}</td>
                        <td className="pr-2 text-right">
                          {s.survey_status === "VERIFIED" ? (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" /> ĐÃ ĐO
                            </span>
                          ) : (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9.5px] text-slate-400">CHỜ ĐO</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
