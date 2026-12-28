import type React from "react";
import { ENGINE_URL, toFriendlyError, type AppUpdateState } from "./storeHelpers";

export function createAppUpdateActions(params: {
  config: any;
  appUpdate: AppUpdateState;
  appUpdateModeRef?: React.MutableRefObject<"source" | "packaged">;
  setAppUpdate: React.Dispatch<React.SetStateAction<AppUpdateState>>;
}) {
  const { config, appUpdate, appUpdateModeRef, setAppUpdate } = params;

  const handleCheckAppUpdate = async (
    repoOverride?: string,
    branchOverride?: string,
    mirrorOverride?: string,
    silent = false
  ): Promise<boolean> => {
    const repo = (repoOverride ?? config?.update?.repo ?? "").trim();
    const branch = (branchOverride ?? config?.update?.branch ?? "main").trim() || "main";
    const mirror = (
      mirrorOverride ??
      config?.update?.mirror_prefix ??
      localStorage.getItem("yanhe_update_mirror") ??
      "auto"
    ).trim();

    if (!silent) {
      setAppUpdate((prev) => ({
        ...prev,
        status: "checking",
        percent: 0,
        message: mirror ? "正在通过加速镜像检查最新版本..." : "正在连接 GitHub 检查最新版本...",
      }));
    }

    try {
      const currentMode = appUpdateModeRef?.current ?? appUpdate.mode;
      if (currentMode === "packaged" && window.yanheDesktop?.checkPackagedUpdate) {
        const res = await window.yanheDesktop.checkPackagedUpdate(
          repo || undefined,
          mirror || undefined
        );
        if (silent && !res.ok) return false;
        setAppUpdate((prev) => ({
          ...prev,
          localVersion: res.local_version || prev.localVersion,
          remoteVersion: res.remote_version || prev.localVersion,
          hasUpdate: Boolean(res.has_update),
          updateKind: res.update_kind ?? "none",
          status: res.ok ? (res.has_update ? "available" : "idle") : "error",
          releaseNotes: res.release_notes || "",
          currentReleaseNotes: res.has_update
            ? res.current_release_notes || prev.currentReleaseNotes || ""
            : res.current_release_notes || res.release_notes || prev.currentReleaseNotes || "",
          downloadUrl: "",
          message: res.message || "检查完成",
        }));
        return Boolean(res.ok);
      }

      const qs = new URLSearchParams();
      if (repo) qs.set("repo", repo);
      if (branch) qs.set("branch", branch);
      if (mirror) qs.set("mirror_prefix", mirror);
      const res = await fetch(`${ENGINE_URL}/api/system/update/check?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.detail || `检查更新失败（状态码 ${res.status}）`);
      }
      if (silent && !data.ok) return false;
      setAppUpdate((prev) => ({
        ...prev,
        localVersion: data.local_version || prev.localVersion,
        remoteVersion: data.remote_version || prev.localVersion,
        hasUpdate: Boolean(data.has_update),
        status: data.ok ? (data.has_update ? "available" : "idle") : "error",
        releaseNotes: data.release_notes || "",
        currentReleaseNotes: data.has_update
          ? data.current_release_notes || prev.currentReleaseNotes || ""
          : data.current_release_notes || data.release_notes || prev.currentReleaseNotes || "",
        downloadUrl: data.download_url || "",
        message: data.message || "检查完成",
      }));
      return Boolean(data.ok);
    } catch (err) {
      if (silent) return false;
      setAppUpdate((prev) => ({
        ...prev,
        status: "error",
        message: toFriendlyError(err, "检查更新失败，请确认网络或仓库配置"),
      }));
      return false;
    }
  };

  const handleApplyAppUpdate = async (
    repoOverride?: string,
    branchOverride?: string,
    mirrorOverride?: string
  ) => {
    const repo = (repoOverride ?? config?.update?.repo ?? "").trim();
    const branch = (branchOverride ?? config?.update?.branch ?? "main").trim() || "main";
    const mirror = (
      mirrorOverride ??
      config?.update?.mirror_prefix ??
      localStorage.getItem("yanhe_update_mirror") ??
      ""
    ).trim();

    setAppUpdate((prev) => ({
      ...prev,
      status: "updating",
      percent: 5,
      message:
        prev.mode === "packaged"
          ? prev.updateKind === "ui_bundle"
            ? "正在启动轻量界面包下载..."
            : "正在启动完整安装包下载..."
          : "正在准备下载最新源码...",
    }));

    try {
      const currentMode = appUpdateModeRef?.current ?? appUpdate.mode;
      if (currentMode === "packaged" && window.yanheDesktop?.downloadPackagedUpdate) {
        const res = await window.yanheDesktop.downloadPackagedUpdate(mirror || undefined);
        if (!res.ok) {
          throw new Error(res.message || "下载更新包失败");
        }
        return;
      }

      const res = await fetch(`${ENGINE_URL}/api/system/update/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          download_url: appUpdate.downloadUrl,
          repo,
          branch,
          mirror_prefix: mirror,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.detail || `更新失败（状态码 ${res.status}）`);
      }
      setAppUpdate((prev) => ({
        ...prev,
        status: "ready_restart",
        percent: 100,
        remoteVersion: data.new_version || prev.remoteVersion,
        hasUpdate: false,
        message: `源码已更新并重新编译完成（共更新 ${data.updated_files ?? 0} 个文件），点击「立即重启生效」即可使用新版。`,
      }));
    } catch (err) {
      setAppUpdate((prev) => ({
        ...prev,
        status: "error",
        message: toFriendlyError(err, "自动更新未完成，原软件未受影响，请稍后重试"),
      }));
    }
  };

  const handleRestartAfterUpdate = async () => {
    const currentMode = appUpdateModeRef?.current ?? appUpdate.mode;
    if (currentMode === "packaged" && window.yanheDesktop?.installPackagedUpdate) {
      await window.yanheDesktop.installPackagedUpdate();
      return;
    }
    if (window.yanheDesktop?.relaunchApp) {
      await window.yanheDesktop.relaunchApp();
    }
  };

  return {
    handleCheckAppUpdate,
    handleApplyAppUpdate,
    handleRestartAfterUpdate,
  };
}
