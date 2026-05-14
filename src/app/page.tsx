"use client";

import { useState } from "react";
import { Dashboard } from "@/components/pavement/dashboard";
import { Inspector } from "@/components/pavement/inspector";
import { ReportsList } from "@/components/pavement/reports-list";
import { ReportDetail } from "@/components/pavement/report-detail";
import { VisionChat } from "@/components/pavement-chat/vision-chat";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  LayoutDashboard,
  Search,
  FileText,
  Camera,
  MessageSquare,
} from "lucide-react";

type Tab = "dashboard" | "inspect" | "reports" | "chat";

export default function PavementInspectorPage() {
  const [activeTab, setActiveTab] = useState<Tab>("dashboard");
  const [reportSessionId, setReportSessionId] = useState<string | null>(null);
  
  const handleViewReport = (sessionId: string) => {
    setReportSessionId(sessionId);
    // Don't change tab - show report inline
  };

  const handleBackFromReport = () => {
    setReportSessionId(null);
  };

  const handleNavigate = (tab: string) => {
    setReportSessionId(null);
    setActiveTab(tab as Tab);
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* Header */}
      <header className="border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 sticky top-0 z-50 print:hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between h-14">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-gradient-to-br from-orange-500 to-red-600 rounded-lg flex items-center justify-center">
                  <Camera className="w-4 h-4 text-white" />
                </div>
                <div>
                  <h1 className="text-sm font-bold leading-none text-foreground">
                    PavementAI
                  </h1>
                  <p className="text-[10px] text-muted-foreground leading-none mt-0.5">
                    AI-Powered Inspection
                  </p>
                </div>
              </div>
            </div>

            {/* Navigation */}
            <nav className="flex items-center gap-1">
              <Button
                variant={activeTab === "dashboard" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => handleNavigate("dashboard")}
                className="text-xs"
              >
                <LayoutDashboard className="w-3.5 h-3.5 mr-1.5" />
                Dashboard
              </Button>
              <Button
                variant={activeTab === "inspect" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => handleNavigate("inspect")}
                className="text-xs"
              >
                <Search className="w-3.5 h-3.5 mr-1.5" />
                Inspect
              </Button>
              <Button
                variant={activeTab === "reports" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => handleNavigate("reports")}
                className="text-xs"
              >
                <FileText className="w-3.5 h-3.5 mr-1.5" />
                Reports
              </Button>
              <Button
                variant={activeTab === "chat" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => handleNavigate("chat")}
                className="text-xs"
              >
                <MessageSquare className="w-3.5 h-3.5 mr-1.5" />
                Vision Chat
              </Button>
            </nav>
          </div>
        </div>
      </header>

      {/* Content */}
      <main className="flex-1">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
          {reportSessionId ? (
            <ReportDetail
              sessionId={reportSessionId}
              onBack={handleBackFromReport}
            />
          ) : activeTab === "dashboard" ? (
            <Dashboard onNavigate={handleNavigate} />
          ) : activeTab === "inspect" ? (
            <Inspector onViewReport={handleViewReport} />
          ) : activeTab === "reports" ? (
            <ReportsList onViewReport={handleViewReport} />
          ) : activeTab === "chat" ? (
            <VisionChat />
          ) : null}
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t bg-muted/30 mt-auto print:hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3">
          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
            <p>
              PavementAI — AI-Powered Pavement Inspection System
            </p>
            <p>
              Powered by NVIDIA NIM · Llama-3.2-11b-Vision (VLM) · Llama-3.3-70b (LLM) · Vision Chat
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
