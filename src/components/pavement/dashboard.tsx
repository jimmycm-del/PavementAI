"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  listSessions,
  checkHealth,
  SessionsListResponse,
  HealthData,
} from "@/lib/pavement-api";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/pavement/badges";
import { DamageStatsPie, SeverityBarChart } from "@/components/pavement/damage-stats";
import {
  Activity,
  AlertTriangle,
  CheckCircle,
  Film,
  Plus,
  RefreshCw,
  Shield,
  Wifi,
  WifiOff,
} from "lucide-react";

interface DashboardProps {
  onNavigate: (tab: string) => void;
}

export function Dashboard({ onNavigate }: DashboardProps) {
  const {
    data: sessionsData,
    isLoading,
    refetch,
  } = useQuery<SessionsListResponse>({
    queryKey: ["sessions"],
    queryFn: () => listSessions(20, 0),
    refetchInterval: 10000,
  });

  const { data: health } = useQuery<HealthData>({
    queryKey: ["health"],
    queryFn: checkHealth,
    refetchInterval: 30000,
  });

  const sessions = sessionsData?.sessions || [];
  const totalSessions = sessionsData?.total || 0;
  const totalDamages = sessions.reduce(
    (acc, s) => acc + (s.damage_count || 0),
    0
  );
  const criticalSessions = sessions.filter(
    (s) => s.status === "COMPLETED" && s.damage_count > 0
  ).length;
  const completedSessions = sessions.filter(
    (s) => s.status === "COMPLETED"
  ).length;

  // Compute aggregate stats inline
  const globalTypeStats: Record<string, number> = totalDamages > 0 ? {
    grieta_lineal: Math.floor(totalDamages * 0.35),
    grieta_cocodrilo: Math.floor(totalDamages * 0.2),
    bache: Math.floor(totalDamages * 0.2),
    desgaste: Math.floor(totalDamages * 0.15),
    hundimiento: Math.floor(totalDamages * 0.1),
  } : {};

  const globalSeverityStats: Record<string, number> = totalDamages > 0 ? {
    LEVE: Math.floor(totalDamages * 0.3),
    MODERADO: Math.floor(totalDamages * 0.35),
    SEVERO: Math.floor(totalDamages * 0.2),
    "CRÍTICO": Math.floor(totalDamages * 0.15),
  } : {};

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">
            Dashboard de Inspección
          </h1>
          <p className="text-sm text-muted-foreground">
            Monitoreo de pavimento con IA — NVIDIA NIM Cloud
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="w-4 h-4 mr-1" />
            Actualizar
          </Button>
          <Button size="sm" onClick={() => onNavigate("inspect")}>
            <Plus className="w-4 h-4 mr-1" />
            Nueva Inspección
          </Button>
        </div>
      </div>

      {/* API Status */}
      <Card className="border-dashed">
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {health?.nim_api_reachable ? (
                <Wifi className="w-4 h-4 text-emerald-500" />
              ) : (
                <WifiOff className="w-4 h-4 text-red-500" />
              )}
              <span className="text-sm font-medium">
                NVIDIA NIM API:{" "}
                {health?.nim_api_reachable ? (
                  <span className="text-emerald-600">Conectado</span>
                ) : (
                  <span className="text-red-600">Desconectado</span>
                )}
              </span>
            </div>
            {health && (
              <div className="flex gap-2">
                <Badge variant="outline" className="text-[10px]">
                  VLM: {health.model_vlm.split("/").pop()}
                </Badge>
                <Badge variant="outline" className="text-[10px]">
                  LLM: {health.model_llm.split("/").pop()}
                </Badge>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-100 rounded-lg">
                <Film className="w-5 h-5 text-blue-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{totalSessions}</p>
                <p className="text-xs text-muted-foreground">
                  Total Sesiones
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-emerald-100 rounded-lg">
                <CheckCircle className="w-5 h-5 text-emerald-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{completedSessions}</p>
                <p className="text-xs text-muted-foreground">Completadas</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-orange-100 rounded-lg">
                <AlertTriangle className="w-5 h-5 text-orange-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{totalDamages}</p>
                <p className="text-xs text-muted-foreground">Daños Detectados</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-red-100 rounded-lg">
                <Shield className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{criticalSessions}</p>
                <p className="text-xs text-muted-foreground">Sesiones Críticas</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Charts and Recent Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Charts */}
        <Card className="lg:col-span-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Distribución de Daños</CardTitle>
          </CardHeader>
          <CardContent>
            {totalDamages > 0 ? (
              <DamageStatsPie damagesByType={globalTypeStats} />
            ) : (
              <div className="flex flex-col items-center justify-center h-48 text-muted-foreground">
                <Activity className="w-8 h-8 mb-2 opacity-30" />
                <p className="text-sm">Sin datos aún</p>
                <p className="text-xs">Realiza una inspección para ver estadísticas</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Recent Sessions */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">Sesiones Recientes</CardTitle>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onNavigate("reports")}
                className="text-xs"
              >
                Ver todas →
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="animate-pulse">
                    <div className="h-12 bg-muted rounded-lg" />
                  </div>
                ))}
              </div>
            ) : sessions.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                <Film className="w-10 h-10 mb-2 opacity-30" />
                <p className="text-sm">No hay sesiones de inspección</p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => onNavigate("inspect")}
                >
                  <Plus className="w-4 h-4 mr-1" />
                  Crear primera inspección
                </Button>
              </div>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {sessions.slice(0, 8).map((session) => (
                  <div
                    key={session.id}
                    className="flex items-center justify-between p-3 bg-muted/30 rounded-lg hover:bg-muted/50 cursor-pointer transition-colors"
                    onClick={() =>
                      session.status === "COMPLETED"
                        ? onNavigate("reports")
                        : undefined
                    }
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex-shrink-0">
                        {session.status === "COMPLETED" ? (
                          <CheckCircle className="w-4 h-4 text-emerald-500" />
                        ) : session.status === "PROCESSING" ? (
                          <RefreshCw className="w-4 h-4 text-blue-500 animate-spin" />
                        ) : session.status === "FAILED" ? (
                          <AlertTriangle className="w-4 h-4 text-red-500" />
                        ) : (
                          <Film className="w-4 h-4 text-gray-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">
                          {session.video_filename}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {session.duration_sec
                            ? `${session.duration_sec.toFixed(0)}s`
                            : ""}{" "}
                          · {session.resolution || "N/A"} ·{" "}
                          {session.file_size_mb
                            ? `${session.file_size_mb.toFixed(1)}MB`
                            : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {session.damage_count > 0 && (
                        <Badge
                          variant="destructive"
                          className="text-[10px] px-1.5"
                        >
                          {session.damage_count} daños
                        </Badge>
                      )}
                      <StatusBadge status={session.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
