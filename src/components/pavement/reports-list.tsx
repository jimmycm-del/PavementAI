"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  listSessions,
  deleteSession,
  SessionsListResponse,
  SessionInfo,
} from "@/lib/pavement-api";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/pavement/badges";
import {
  Film,
  Search,
  Trash2,
  Eye,
  RefreshCw,
  AlertTriangle,
  Clock,
  HardDrive,
} from "lucide-react";

interface ReportsListProps {
  onViewReport: (sessionId: string) => void;
}

export function ReportsList({ onViewReport }: ReportsListProps) {
  const [search, setSearch] = useState("");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [deleting, setDeleting] = useState<string | null>(null);

  const {
    data: sessionsData,
    isLoading,
    refetch,
  } = useQuery<SessionsListResponse>({
    queryKey: ["sessions"],
    queryFn: () => listSessions(50, 0),
    refetchInterval: 15000,
  });

  const sessions = sessionsData?.sessions || [];

  const filtered = sessions.filter((s) => {
    const matchesSearch =
      !search ||
      s.video_filename.toLowerCase().includes(search.toLowerCase()) ||
      s.id.toLowerCase().includes(search.toLowerCase());
    return matchesSearch;
  });

  const handleDelete = async (id: string) => {
    if (!confirm("¿Eliminar esta sesión y todos sus datos?")) return;
    setDeleting(id);
    try {
      await deleteSession(id);
      refetch();
    } catch {
      // handle error
    }
    setDeleting(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">
            Reportes de Inspección
          </h1>
          <p className="text-sm text-muted-foreground">
            Historial de sesiones y reportes generados
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()}>
          <RefreshCw className="w-4 h-4 mr-1" />
          Actualizar
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Buscar por nombre o ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={severityFilter} onValueChange={setSeverityFilter}>
          <SelectTrigger className="w-full sm:w-44">
            <SelectValue placeholder="Severidad" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas las severidades</SelectItem>
            <SelectItem value="CRITICO">Crítico</SelectItem>
            <SelectItem value="SEVERO">Severo</SelectItem>
            <SelectItem value="MODERADO">Moderado</SelectItem>
            <SelectItem value="LEVE">Leve</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-8 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="animate-pulse h-12 bg-muted rounded" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <Film className="w-10 h-10 mb-2 opacity-30" />
              <p className="text-sm">No hay sesiones de inspección</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Video</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="hidden md:table-cell">Duración</TableHead>
                  <TableHead className="hidden md:table-cell">Resolución</TableHead>
                  <TableHead>Daños</TableHead>
                  <TableHead className="hidden sm:table-cell">Fecha</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((session) => (
                  <TableRow key={session.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Film className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                        <span className="text-sm font-medium truncate max-w-[150px]">
                          {session.video_filename}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={session.status} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="w-3 h-3" />
                        {session.duration_sec
                          ? `${session.duration_sec.toFixed(0)}s`
                          : "—"}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-xs text-muted-foreground">
                      {session.resolution || "—"}
                    </TableCell>
                    <TableCell>
                      {session.damage_count > 0 ? (
                        <span className="text-sm font-medium text-orange-600">
                          {session.damage_count}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          0
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-xs text-muted-foreground">
                      {new Date(session.created_at).toLocaleDateString("es-MX", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        {session.status === "COMPLETED" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onViewReport(session.id)}
                            className="h-7 px-2"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDelete(session.id)}
                          disabled={deleting === session.id}
                          className="h-7 px-2 text-red-500 hover:text-red-700"
                        >
                          {deleting === session.id ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
