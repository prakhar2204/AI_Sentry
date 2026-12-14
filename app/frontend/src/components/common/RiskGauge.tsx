import React, { useEffect, useState } from "react";
import "./RiskGauge.css";

type RiskLevel = "low" | "medium" | "high" | "critical" | "none" | "unknown";

interface RiskGaugeProps {
  score: number;
  size?: number;
  strokeWidth?: number;
  animated?: boolean;
  label?: string;
  className?: string;
  riskLevel?: string;
}

export function RiskGauge({ score, size = 160, strokeWidth = 10, animated = true,
  label = "Risk Score", className = "", riskLevel }: RiskGaugeProps) {
  const validScore = Number.isFinite(score);
  const value = validScore ? Math.max(0, Math.min(100, score)) : 0;
  const reportedLevel = riskLevel?.toLowerCase();
  const level: RiskLevel = !validScore ? "unknown"
    : reportedLevel && ["low", "medium", "high", "critical", "none"].includes(reportedLevel)
      ? reportedLevel as RiskLevel
      : value < 25 ? "low" : value < 50 ? "medium" : value < 75 ? "high" : "critical";
  const levelLabel = level === "none" ? "NO FINDINGS" : level === "unknown" ? "UNAVAILABLE" : level.toUpperCase();
  const diameter = Number.isFinite(size) ? Math.max(64, size) : 160;
  const thickness = Number.isFinite(strokeWidth) ? Math.max(1, Math.min(diameter / 4, strokeWidth)) : 10;
  const center = diameter / 2;
  const radius = (diameter - thickness * 2) / 2;
  // Clockwise 270-degree arc: bottom-left → top → bottom-right. Gap is centered below.
  const inset = radius / Math.sqrt(2);
  const path = `M ${center - inset} ${center + inset} A ${radius} ${radius} 0 1 1 ${center + inset} ${center + inset}`;
  const [ready, setReady] = useState(!animated);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  useEffect(() => {
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!preference) return;
    const update = () => setReducedMotion(preference.matches);
    update();
    preference.addEventListener?.("change", update);
    return () => preference.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    if (!animated || reducedMotion) { setReady(true); return; }
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, [animated, reducedMotion]);

  const displayedValue = ready || reducedMotion || !animated ? value : 0;
  return (
    <div className={`risk-gauge risk-gauge--${level} ${className}`} role="img"
      aria-label={validScore ? `${label}: ${value} out of 100 — ${level === "none" ? "no findings reported" : `${levelLabel} risk`}` : `${label}: unavailable`}>
      <svg width={diameter} height={diameter} viewBox={`0 0 ${diameter} ${diameter}`} className="risk-gauge__svg" aria-hidden="true">
        <path d={path} className="risk-gauge__track" fill="none" strokeWidth={thickness} strokeLinecap="round" />
        <path d={path} className="risk-gauge__fill" pathLength={100} fill="none"
          strokeWidth={thickness} strokeLinecap="butt" strokeDasharray="100 100"
          strokeDashoffset={100 - displayedValue}
          style={{ fill: "none", opacity: displayedValue > 0 ? 1 : 0, transition: animated && !reducedMotion ? "stroke-dashoffset 700ms ease-out" : "none" }} />
        <text x={center} y={center - diameter * 0.04} className="risk-gauge__label"
          style={{ fontSize: diameter * 0.23 }} textAnchor="middle">{validScore ? value : "—"}</text>
        <text x={center} y={center + diameter * 0.13} className="risk-gauge__sublabel"
          style={{ fontSize: diameter * 0.075 }} textAnchor="middle">out of 100</text>
        <text x={center} y={diameter * 0.89} className="risk-gauge__level"
          style={{ fontSize: diameter * 0.068 }} textAnchor="middle">{levelLabel}</text>
      </svg>
      <span className="risk-gauge__title">{label}</span>
    </div>
  );
}

export default RiskGauge;
