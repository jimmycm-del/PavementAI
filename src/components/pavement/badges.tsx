"use client";

import { Badge } from "@/components/ui/badge";

const SEVERITY_STYLES: Record<string, string> = {
  LEVE: "bg-emerald-100 text-emerald-800 border-emerald-300",
  MODERADO: "bg-amber-100 text-amber-800 border-amber-300",
  SEVERO: "bg-orange-100 text-orange-800 border-orange-300",
  "CRÍTICO": "bg-red-100 text-red-800 border-red-300",
};

const SEVERITY_DOT: Record<string, string> = {
  LEVE: "bg-emerald-500",
  MODERADO: "bg-amber-500",
  SEVERO: "bg-orange-500",
  "CRÍTICO": "bg-red-500",
};

interface SeverityBadgeProps {
  severity: string;
  className?: string;
}

export function SeverityBadge({ severity, className = "" }: SeverityBadgeProps) {
  const style = SEVERITY_STYLES[severity] || "bg-gray-100 text-gray-800 border-gray-300";
  const dot = SEVERITY_DOT[severity] || "bg-gray-500";

  return (
    <Badge variant="outline" className={`${style} font-semibold text-xs ${className}`}>
      <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${dot}`} />
      {severity}
    </Badge>
  );
}

const DAMAGE_TYPE_LABELS: Record<string, string> = {
  grieta_lineal: "Grieta Lineal",
  grieta_cocodrilo: "Grieta Cocodrilo",
  bache: "Bache",
  desgaste: "Desgaste",
  hundimiento: "Hundimiento",
  sin_daño: "Sin Daño",
};

const DAMAGE_TYPE_ICONS: Record<string, string> = {
  grieta_lineal: "📏",
  grieta_cocodrilo: "🐊",
  bache: "🕳️",
  desgaste: "🔄",
  hundimiento: "⬇️",
  sin_daño: "✅",
};

interface DamageTypeBadgeProps {
  tipo: string;
  className?: string;
}

export function DamageTypeBadge({ tipo, className = "" }: DamageTypeBadgeProps) {
  const label = DAMAGE_TYPE_LABELS[tipo] || tipo;
  const icon = DAMAGE_TYPE_ICONS[tipo] || "⚠️";

  return (
    <Badge variant="secondary" className={`text-xs ${className}`}>
      {icon} {label}
    </Badge>
  );
}

const STATUS_STYLES: Record<string, string> = {
  PENDING: "bg-gray-100 text-gray-700 border-gray-300",
  PROCESSING: "bg-blue-100 text-blue-700 border-blue-300",
  COMPLETED: "bg-emerald-100 text-emerald-700 border-emerald-300",
  FAILED: "bg-red-100 text-red-700 border-red-300",
};

interface StatusBadgeProps {
  status: string;
  className?: string;
}

export function StatusBadge({ status, className = "" }: StatusBadgeProps) {
  const style = STATUS_STYLES[status] || "bg-gray-100 text-gray-700 border-gray-300";
  return (
    <Badge variant="outline" className={`${style} font-medium text-xs ${className}`}>
      {status}
    </Badge>
  );
}

const CONDITION_STYLES: Record<string, string> = {
  BUENA: "bg-emerald-100 text-emerald-800",
  REGULAR: "bg-amber-100 text-amber-800",
  MALA: "bg-orange-100 text-orange-800",
  MUY_MALA: "bg-red-100 text-red-800",
};

interface ConditionBadgeProps {
  condition: string;
  className?: string;
}

export function ConditionBadge({ condition, className = "" }: ConditionBadgeProps) {
  const style = CONDITION_STYLES[condition] || "bg-gray-100 text-gray-800";
  return (
    <Badge className={`${style} text-xs font-medium ${className}`}>
      {condition}
    </Badge>
  );
}
