import { useEffect, useState } from "react";
import type { UiLang } from "../i18n";
import { getDeltaHAudit } from "../services/api";
import type { DeltaHAudit } from "../types/research";

export function DeltaHUncertainty({ uiLang, fastMode = false }: { uiLang: UiLang; fastMode?: boolean }) {
  const vi = uiLang === "vi";
  const [open, setOpen] = useState(false);
  return (
    <aside className="mt-2 rounded-md border border-amber-300/70 bg-amber-50/70 p-2 text-[11px] leading-relaxed text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
      <p className="font-semibold">{vi ? "Δh mô phỏng · chưa kiểm chứng độ chính xác đến cm" : "Simulated Δh · centimetre accuracy unverified"}</p>
      <p>{vi
        ? "Lưới địa hình 30 m là độ phân giải ngang. Sai số cao độ và giả định cầu/cống có thể làm thay đổi Δh; tác động CT.01 là giả thuyết cần kiểm chứng. P95 theo không gian không phải độ tin cậy 95%."
        : "The 30 m terrain grid describes horizontal spacing. Elevation errors and bridge/culvert assumptions can change Δh; the CT.01 effect remains a hypothesis. Spatial P95 is not 95% confidence."}</p>
      {fastMode && <p className="mt-1 font-medium">{vi
        ? "Chế độ AI nhanh có thể bỏ sót chênh lệch nhỏ. Hãy đối chiếu bằng chế độ Chi tiết; cả hai chế độ đều chưa xác nhận tác động thực tế đến cm."
        : "Fast AI may miss small scenario differences. Cross-check with Detailed mode; neither mode verifies centimetre-scale real-world effects."}</p>}
      <details className="mt-1" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer font-medium">{vi ? "Xem kiểm tra độ nhạy 0 đồng đã chạy" : "View completed local sensitivity screening"}</summary>
        {open && <AuditResults uiLang={uiLang} />}
      </details>
    </aside>
  );
}

function AuditResults({ uiLang }: { uiLang: UiLang }) {
  const vi = uiLang === "vi";
  const [audit, setAudit] = useState<DeltaHAudit | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    getDeltaHAudit(controller.signal).then((value) => {
      if (!controller.signal.aborted) setAudit(value);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);
  if (failed) return <p role="status">{vi ? "Chưa tải được kiểm định. Chưa xác định khoảng không chắc chắn." : "Screening unavailable. No uncertainty range assigned."}</p>;
  if (!audit) return <p role="status">{vi ? "Đang tải kiểm định…" : "Loading screening…"}</p>;
  if (!audit.artifacts_current) return <p role="status">{vi ? "Mô hình hoặc dữ liệu đã thay đổi từ lần kiểm định. Cần chạy lại trước khi dùng khoảng kết quả." : "Model or data changed since screening. Re-run before using its ranges."}</p>;
  const direction = {
    positive_in_tested_cases: vi ? "Tăng trong các cấu hình đã thử" : "Increases in tested cases",
    negative_in_tested_cases: vi ? "Giảm trong các cấu hình đã thử" : "Decreases in tested cases",
    changes_sign: vi ? "Đổi chiều theo giả định" : "Direction changes with assumptions",
    unresolved: vi ? "Chưa xác định rõ chiều tác động" : "Direction unresolved",
  };
  const number = (value: number) => value.toLocaleString(vi ? "vi-VN" : "en-GB", { maximumFractionDigits: 3 });
  return <div className="mt-2 space-y-2">
    <p>{vi
      ? `Bộ thử riêng: S2 − S1, lưới ${audit.scope.mesh_m} m, ${audit.scope.sim_hours} giờ, khởi đầu khô. Cấu hình gốc Q=${number(audit.scope.q_m3s)} m³/s, mưa ${audit.scope.rain_mm} mm/24h, triều ${audit.scope.tide_m} m; có thay đổi đầu vào quanh cấu hình gốc.`
      : `Separate screening: S2 − S1, ${audit.scope.mesh_m} m grid, ${audit.scope.sim_hours} h, cold start. Reference Q=${number(audit.scope.q_m3s)} m³/s, rain ${audit.scope.rain_mm} mm/24h, tide ${audit.scope.tide_m} m; inputs varied around this reference.`}</p>
    <p className="font-semibold">{vi ? "Khoảng dưới đây thuộc bộ thử này, không tự áp dụng cho kịch bản đang chọn." : "These ranges belong to this screening, not automatically to the selected scenario."}</p>
    {audit.zones.map((zone) => <div key={zone.id}>
      <p className="font-semibold">{zone.id === "west_0_5km" ? (vi ? "Phía Tây 0–5 km" : "West 0–5 km") : (vi ? "Xã Hòa Thịnh" : "Hòa Thịnh commune")} · {zone.case_count} {vi ? "cấu hình" : "cases"}</p>
      <p>{direction[zone.mean_direction]} ({vi ? "theo Δh trung bình vùng" : "zone-mean Δh"}).</p>
      <p>{vi ? "Δh trung bình vùng, trung vị [nhỏ nhất; lớn nhất]" : "Zone-mean Δh, median [min; max]"}: {number(zone.mean_m.median)} [{number(zone.mean_m.min)}; {number(zone.mean_m.max)}] m.</p>
      <p>{vi ? "P95 theo không gian, trung vị [nhỏ nhất; lớn nhất]" : "Spatial P95, median [min; max]"}: {number(zone.spatial_p95_m.median)} [{number(zone.spatial_p95_m.min)}; {number(zone.spatial_p95_m.max)}] m.</p>
    </div>)}
    {audit.production_engine_diagnostic?.zones?.west_0_5km && <p>
      {vi ? "Đối chiếu hai chế độ hiện dùng ở cấu hình gốc, lưới 150 m — P95 phía Tây: AI nhanh " : "Current engines at the reference forcing, 150 m grid — west spatial P95: Fast AI "}
      {number(audit.production_engine_diagnostic.zones.west_0_5km.fast_lgbm.spatial_p95_m)} m;
      {vi ? " chế độ lai " : " hybrid "}
      {number(audit.production_engine_diagnostic.zones.west_0_5km.lsg_hybrid.spatial_p95_m)} m.
      {vi ? " Đây là hai dự đoán để đối chiếu, chưa phải sai số so với thực đo." : " These are two predictions for comparison, not errors against observations."}
    </p>}
    <p>{vi
      ? "Đây là khoảng biến thiên theo giả định, không phải khoảng tin cậy 95% hay bằng chứng nhân quả. Chỉ tiêu là chênh lệch độ sâu cực đại 12 giờ trên vùng cố định, gồm cả ô khô. Ngưỡng phân loại ±1 cm là quy tắc báo cáo, không phải độ chính xác. Chưa bao quát mọi sai số địa hình và chưa kiểm chứng thực địa."
      : "These are assumption ranges, not 95% confidence intervals or causal evidence. The quantity is the difference of 12-hour maximum depths on fixed supports including dry cells. The ±1 cm classification threshold is a reporting rule, not accuracy. Terrain uncertainty is not exhaustive; no field validation."}</p>
    <a href="/api/research/delta-h-audit" target="_blank" rel="noreferrer" className="underline">{vi ? "Mở kết quả và nguồn gốc tính toán (JSON)" : "Open results and provenance (JSON)"}</a>
  </div>;
}
