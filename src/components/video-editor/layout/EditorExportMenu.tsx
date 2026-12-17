import { SlidingTagList } from "@/components/ui/choice-group";
import { useI18n as useUiLocale } from "@/contexts/I18nContext";
import "./EditorExportMenu.css";
import { Tag, TagGroup } from "@heroui/react";
import { motion, useReducedMotion } from "motion/react";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useOptionalBilling } from "@/components/billing/BillingProvider";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RecordlyMark } from "@/components/ui/RecordlyMark";
import type { useI18n } from "@/contexts/I18nContext";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import { captureProjectThumbnailCanvas } from "@/lib/projectThumbnailCanvas";
import { matchesShortcut, OPEN_EXPORT_MENU_SHORTCUT } from "@/lib/shortcuts";
import { uiSpring } from "@/lib/uiSpring";
import { CloudShareButton } from "../cloud/CloudShareButton";
import { getProjectShare, isProjectShareStale } from "../cloud/projectShareLinks";
import { ExportSettingsMenu } from "../ExportSettingsMenu";
import type { useExportDimensions } from "../export/useExportDimensions";
import type { useExportSession } from "../export/useExportSession";
import type { useExportSettings } from "../export/useExportSettings";
import type { BatchClipExportController, BatchRetryRequest } from "../export/useBatchClipExport";
import type { useExportStatusViewModel } from "../export/useExportStatusViewModel";
import type { ShareEvent } from "../hooks/agentWorkflow";
import type { VideoPlaybackRef } from "../VideoPlayback";
import { EditorExportCard } from "./EditorExportCard";
import { PublishLinkIcon, PublishSaveIcon } from "./PublishDestinationIcons";

type Props = {
	projectRevision?: string;
	projectPath?: string | null;
	projectSourcePath?: string | null;
	openedSavedProject?: boolean;
	t: ReturnType<typeof useI18n>["t"];
	videoPlaybackRef?: RefObject<VideoPlaybackRef | null>;
	exportSettings: ReturnType<typeof useExportSettings>;
	exportSession: ReturnType<typeof useExportSession>;
	exportDimensions: ReturnType<typeof useExportDimensions>;
	exportStatus: ReturnType<typeof useExportStatusViewModel>;
	hasCaptionsForSidecar: boolean;
	nvidiaCudaExportAvailable: boolean;
	experimentalNvidiaCudaExport: boolean;
	setExperimentalNvidiaCudaExport: (enabled: boolean) => void;
	handleOpenExportDropdown: () => void;
	handleExportDropdownClose: () => void;
	handleCancelExport: () => void;
	handleRetrySaveExport: () => void;
	handleStartExportFromDropdown: () => void;
	revealExportedFile: () => void;
	exportMessage: string | null;
	batchExport: BatchClipExportController & {
		handleStartBatchExport: (retry?: BatchRetryRequest) => Promise<void>;
	};
	projectTitle: string;
	prepareExportForShare: () => Promise<string | undefined>;
	onRequestShareSignIn: () => void;
	shareRequestNonce: number;
	/** Set false while the dashboard is open so Ctrl/Cmd+E cannot open the menu behind it. */
	exportShortcutEnabled?: boolean;
	authToken?: string;
	accountId?: string;
};

export function EditorExportMenu(props: Props) {
	const { t: uiText } = useUiLocale();
	const billing = useOptionalBilling();
	const openPricing = billing?.openPricing;
	const shareLinkLabel = uiText("ui.createShareLink");
	const saveToDeviceLabel = uiText("ui.saveToDevice", "Save to device");
	const { publishDestination: destination, setPublishDestination: setDestination } =
		props.exportSettings;
	const [shareBusy, setShareBusy] = useState(false);
	const [hasStartedShare, setHasStartedShare] = useState(false);
	const [shareContainer, setShareContainer] = useState<HTMLDivElement | null>(null);
	const [thumbnail, setThumbnail] = useState<string>();
	const { videoPlaybackRef } = props;
	const {
		isExporting,
		exportProgress,
		exportError,
		showExportDropdown,
		setShowExportDropdown,
		exportedFilePath,
		hasPendingExportSave,
	} = props.exportSession;
	const requestSharingUpgrade = useCallback(() => {
		setShowExportDropdown(false);
		openPricing?.("share");
	}, [openPricing, setShowExportDropdown]);
	const captureThumbnail = useCallback(() => {
		const preview = videoPlaybackRef?.current;
		const app = preview?.app;
		try {
			const canvas = app?.canvas;
			if (
				app &&
				preview?.composedFrame &&
				canvas instanceof HTMLCanvasElement &&
				canvas.width &&
				canvas.height
			) {
				app.render();
				setThumbnail(captureProjectThumbnailCanvas(canvas, canvas.width, canvas.height));
				return;
			}
		} catch {
			// The export can proceed with the format icon when the preview cannot be captured.
		}
		setThumbnail(undefined);
	}, [videoPlaybackRef]);
	const handleShareBusyChange = useCallback((busy: boolean) => {
		setShareBusy(busy);
		if (busy) setHasStartedShare(true);
	}, []);
	const localExportInProgress = destination === "local" && isExporting;
	const showLocalExportCard =
		destination === "local" && (isExporting || Boolean(exportError || exportedFilePath));
	// The export cancel handler closes the dropdown; keep the share visible until cleanup settles.
	const publishMenuOpen =
		(showExportDropdown || (destination === "link" && shareBusy)) && !showLocalExportCard;
	const reducedMotion = useReducedMotion();
	const handledShareRequest = useRef(0);
	useEffect(() => {
		function handle(event: Event) {
			const detail = (event as CustomEvent<ShareEvent>).detail;
			if (!detail || detail.path !== props.projectPath) return;
			if (shareBusy) {
				detail.result = { state: "uploading" };
				return;
			}
			const link = props.accountId
				? getProjectShare(detail.path, props.accountId)
				: undefined;
			if (
				link &&
				props.projectRevision &&
				!isProjectShareStale(link, props.projectRevision)
			) {
				detail.result = { state: "shared", url: link.url };
				return;
			}
			if (detail.open && !isExporting) {
				setDestination("link");
				props.handleOpenExportDropdown();
			}
			detail.result = {
				state: props.authToken ? "awaiting_user_approval" : "sign_in_required",
			};
		}
		window.addEventListener("recordly-agent-share", handle);
		return () => window.removeEventListener("recordly-agent-share", handle);
	}, [props, shareBusy, isExporting, setDestination]);
	const contentRef = useRef<HTMLDivElement>(null);
	const [contentHeight, setContentHeight] = useState<number>();
	useLayoutEffect(() => {
		if (!publishMenuOpen) return;
		const content = contentRef.current;
		if (!content) return;
		// The popover scales in on entry. Its bounding rect includes that scale,
		// so measuring it would lock the wrapper to a height smaller than its content.
		const measure = () => setContentHeight(content.offsetHeight);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(content);
		return () => observer.disconnect();
	}, [publishMenuOpen]);
	const { isMac } = useShortcuts();
	const { exportShortcutEnabled = true, handleOpenExportDropdown: openExportDropdown } = props;
	useEffect(() => {
		if (!exportShortcutEnabled || isExporting) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing || event.repeat) return;
			if (!matchesShortcut(event, OPEN_EXPORT_MENU_SHORTCUT, isMac, "primary")) return;
			const target = event.target as HTMLElement | null;
			if (
				target instanceof HTMLInputElement ||
				target instanceof HTMLTextAreaElement ||
				target instanceof HTMLSelectElement ||
				target?.isContentEditable
			)
				return;
			// A modal dialog owns the keyboard; the export popover itself may toggle closed.
			if (target?.closest?.('[role="dialog"]') && !contentRef.current?.contains(target))
				return;
			event.preventDefault();
			// Like Escape and outside clicks, the shortcut must not close the menu during an upload.
			if (shareBusy) return;
			if (showExportDropdown) setShowExportDropdown(false);
			else openExportDropdown();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [
		exportShortcutEnabled,
		isExporting,
		isMac,
		shareBusy,
		showExportDropdown,
		setShowExportDropdown,
		openExportDropdown,
	]);
	useEffect(() => {
		if (
			props.shareRequestNonce > handledShareRequest.current &&
			!props.batchExport.isBatchExporting
		) {
			handledShareRequest.current = props.shareRequestNonce;
			if (isExporting || shareBusy) return;
			setDestination("link");
			props.handleOpenExportDropdown();
		}
	}, [
		props.shareRequestNonce,
		props.handleOpenExportDropdown,
		props.batchExport.isBatchExporting,
		setDestination,
	]);

	const {
		t,
		exportSettings,
		exportSession,
		exportDimensions,
		exportStatus,
		hasCaptionsForSidecar,
		nvidiaCudaExportAvailable,
		experimentalNvidiaCudaExport,
		setExperimentalNvidiaCudaExport,
		handleOpenExportDropdown,
		handleExportDropdownClose,
		handleCancelExport,
		handleRetrySaveExport,
		handleStartExportFromDropdown,
		revealExportedFile,
		exportMessage,
		batchExport,
	} = props;
	const {
		exportQuality,
		setExportQuality,
		exportEncodingMode,
		setExportEncodingMode,
		exportPipelineModel,
		mp4FrameRate,
		setMp4FrameRate,
		exportFormat,
		setExportFormat,
		gifFrameRate,
		setGifFrameRate,
		gifOptimizeSize,
		setGifOptimizeSize,
		gifLoop,
		setGifLoop,
		gifSizePreset,
		setGifSizePreset,
		includeCaptionSidecar,
		setIncludeCaptionSidecar,
	} = exportSettings;
	const {
		isExporting,
		exportProgress,
		exportError,
		showExportDropdown,
		setShowExportDropdown,
		exportedFilePath,
		hasPendingExportSave,
	} = exportSession;
	const { exportMode, setExportMode } = exportSettings;
	const {
		isBatchExporting,
		batchProgress,
		batchSummary,
		batchError,
		validClipCount,
		cancelBatchExport,
		dismissBatchResult,
		handleStartBatchExport,
	} = batchExport;
	const batchModeActive = destination === "local" && exportMode === "separate-clips";
	const batchFormatBlocked = exportFormat === "gif";
	const { gifOutputDimensions, mp4OutputDimensions } = exportDimensions;
	const {
		isExportPreparing,
		isExportSaving,
		isRenderingAudio,
		isExportFinalSaveIndeterminate,
		isLightningExportInProgress,
		isLegacyExportInProgress,
		exportFinalizingProgress,
		exportRenderSpeedLabel,
		exportPercentLabel,
		runtimeLabel: exportRuntimeLabel,
		nativeSkipLabel: exportNativeSkipLabel,
	} = exportStatus;

	const settingsForm = (
		<ExportSettingsMenu
			nativeMetalExport={
				exportSettings.metalAvailable ? exportSettings.nativeMetalExport : undefined
			}
			onNativeMetalExportChange={exportSettings.setNativeMetalExport}
			advancedExportSettings={exportSettings.advancedExportSettings}
			onAdvancedExportSettingsChange={exportSettings.setAdvancedExportSettings}
			customExportResolution={exportSettings.customExportResolution}
			onCustomExportResolutionChange={exportSettings.setCustomExportResolution}
			mp4SizeEstimate={exportSession.mp4SizeEstimate}
			exportFormat={destination === "link" ? "mp4" : exportFormat}
			onExportFormatChange={setExportFormat}
			exportEncodingMode={exportEncodingMode}
			onExportEncodingModeChange={setExportEncodingMode}
			mp4FrameRate={mp4FrameRate}
			onMp4FrameRateChange={setMp4FrameRate}
			exportPipelineModel={exportPipelineModel}
			experimentalNvidiaCudaExport={experimentalNvidiaCudaExport && nvidiaCudaExportAvailable}
			onExperimentalNvidiaCudaExportChange={setExperimentalNvidiaCudaExport}
			nvidiaCudaExportAvailable={nvidiaCudaExportAvailable}
			exportQuality={exportQuality}
			onExportQualityChange={setExportQuality}
			gifFrameRate={gifFrameRate}
			onGifFrameRateChange={setGifFrameRate}
			gifSizeEstimate={exportSession.gifSizeEstimate}
			gifOptimizeSize={gifOptimizeSize}
			onGifOptimizeSizeChange={setGifOptimizeSize}
			gifLoop={gifLoop}
			onGifLoopChange={setGifLoop}
			gifSizePreset={gifSizePreset}
			onGifSizePresetChange={setGifSizePreset}
			showCaptionSidecarOption={hasCaptionsForSidecar && exportFormat === "mp4"}
			includeCaptionSidecar={includeCaptionSidecar}
			onIncludeCaptionSidecarChange={setIncludeCaptionSidecar}
			mp4OutputDimensions={mp4OutputDimensions}
			gifOutputDimensions={gifOutputDimensions}
			onExport={
				batchModeActive
					? batchFormatBlocked
						? undefined
						: () => void handleStartBatchExport()
					: handleStartExportFromDropdown
			}
			exportActionLabel={
				batchModeActive && !batchFormatBlocked
					? validClipCount > 1
						? t("editor.exportActions.exportSeparateClips", "Export {{count}} clips", {
								count: validClipCount,
							})
						: validClipCount === 1
							? t("editor.exportActions.exportSeparateClipsOne", "Export 1 clip")
							: t("editor.exportActions.noValidClips", "No valid clips to export")
					: undefined
			}
			exportActionDisabled={batchModeActive && (batchFormatBlocked || validClipCount === 0)}
			exportActionHint={
				batchModeActive && !batchFormatBlocked && validClipCount === 0
					? t(
							"editor.exportActions.noValidClipsHint",
							"Trim the timeline to keep at least one clip before exporting.",
						)
					: undefined
			}
			hideHeading
			hideAction={destination === "link"}
			linkMode={destination === "link"}
			className="rounded-none bg-transparent px-5 pt-0 shadow-none"
		/>
	);

	return (
		<>
			<Popover
				open={publishMenuOpen}
				onOpenChange={(open) => {
					if (shareBusy || isBatchExporting) return;
					if (open) {
						handleOpenExportDropdown();
					} else setShowExportDropdown(false);
				}}
				modal={true}
			>
				<PopoverTrigger asChild>
					<Button
						type="button"
						disabled={localExportInProgress || hasPendingExportSave || shareBusy}
						className="inline-flex h-9 min-w-[104px] items-center justify-center gap-2 px-4.5"
					>
						<RecordlyMark />
						<span className="text-sm font-semibold tracking-tight">
							{uiText("ui.publish")}
						</span>
					</Button>
				</PopoverTrigger>
				<PopoverContent
					aria-label={uiText("ui.publish")}
					align="end"
					sideOffset={10}
					className="w-[360px] max-h-none overflow-hidden p-0"
					// Batch commits must not be dismissible mid-flight (UX contract).
					isKeyboardDismissDisabled={shareBusy || isBatchExporting}
					shouldCloseOnInteractOutside={() => !shareBusy && !isBatchExporting}
				>
					<motion.div
						initial={false}
						animate={{ height: contentHeight ?? "auto" }}
						transition={reducedMotion ? { duration: 0 } : uiSpring}
						className="max-h-[inherit] overflow-hidden"
					>
						<div ref={contentRef}>
							<div className="p-5 space-y-3">
								<h2 className="text-sm font-semibold">Publish</h2>
								<TagGroup
									aria-label="Publish destination"
									selectionMode="single"
									disallowEmptySelection
									selectedKeys={[destination]}
									onSelectionChange={(keys) => {
										if (
											keys !== "all" &&
											keys.size > 0 &&
											!isExporting &&
											!isBatchExporting &&
											!shareBusy
										)
											setDestination(keys.has("link") ? "link" : "local");
									}}
								>
									<TagGroup.List className="flex gap-2">
										<Tag
											id="link"
											isDisabled={
												isExporting || isBatchExporting || shareBusy
											}
											className="h-24 flex-1 flex-col justify-center gap-2 rounded-xl border border-foreground/10"
										>
											<LinkSimple className="size-6" />
											Link
										</Tag>
										<Tag
											id="local"
											isDisabled={
												isExporting || isBatchExporting || shareBusy
											}
											className="h-24 flex-1 flex-col justify-center gap-2 rounded-xl border border-foreground/10"
										>
											<HardDrive className="size-6" />
											Local
										</Tag>
									</TagGroup.List>
								</TagGroup>
								{destination === "local" && (
									<div className="space-y-1.5">
										<TagGroup
											aria-label={t("editor.exportMode.title", "Output")}
											selectionMode="single"
											disallowEmptySelection
											selectedKeys={[exportMode]}
											onSelectionChange={(keys) => {
												if (keys === "all" || keys.size === 0) return;
												setExportMode(
													keys.has("separate-clips")
														? "separate-clips"
														: "full-timeline",
												);
											}}
										>
											<TagGroup.List className="flex gap-2">
												<Tag
													id="full-timeline"
													textValue={t(
														"editor.exportMode.fullTimeline",
														"Full timeline",
													)}
													className="h-auto min-h-10 flex-1 justify-center gap-0.5 rounded-xl border border-foreground/10 py-2"
												>
													{t(
														"editor.exportMode.fullTimeline",
														"Full timeline",
													)}
												</Tag>
												<Tag
													id="separate-clips"
													isDisabled={batchFormatBlocked}
													textValue={t(
														"editor.exportMode.separateClips",
														"Separate clips",
													)}
													className="h-auto min-h-10 flex-1 justify-center gap-0.5 rounded-xl border border-foreground/10 py-2"
												>
													{t(
														"editor.exportMode.separateClips",
														"Separate clips",
													)}
												</Tag>
											</TagGroup.List>
										</TagGroup>
										{batchModeActive && batchFormatBlocked ? (
											<p className="text-[11px] text-muted-foreground">
												{t(
													"editor.exportMode.gifUnsupported",
													"Separate clips exports MP4 only. Switch the format to MP4, or keep GIF on Full timeline.",
												)}
											</p>
										) : null}
										{batchModeActive && !batchFormatBlocked ? (
											<p className="text-[11px] text-muted-foreground">
												{t(
													"editor.exportMode.separateClipsHint",
													"Saves one MP4 per timeline clip into the folder you pick once.",
												)}
											</p>
										) : null}
										{batchError && !isBatchExporting && !batchSummary ? (
											<p className="text-[11px] text-destructive">
												{batchError}
											</p>
										) : null}
									</div>
								)}
							</div>
							<div>
								{destination === "link" ? (
									<div className="px-5 pb-5">
										<CloudShareButton
											inline
											projectPath={props.projectPath}
											projectTitle={props.projectTitle}
											prepareFile={props.prepareExportForShare}
											onCancelPrepare={handleCancelExport}
											preparationProgress={exportProgress?.percentage ?? 0}
											authToken={props.authToken}
											accountId={props.accountId}
											onBusyChange={setShareBusy}
											onRequestSignIn={() => {
												setShowExportDropdown(false);
												props.onRequestShareSignIn();
											}}
										/>
										{exportError && !shareBusy && (
											<ExportErrorReportButton
												key={exportError}
												error={exportError}
												format="mp4"
											/>
										)}
									</div>
								) : isExporting ? (
									<Card className="rounded-none bg-transparent p-5 text-foreground shadow-none">
										<div className="mb-3 flex items-center justify-between gap-3">
											<div>
												<p className="text-sm font-semibold text-foreground">
													{t(
														"editor.exportStatus.exporting",
														"Exporting",
													)}
												</p>
												<p className="text-xs text-muted-foreground">
													{t(
														"editor.exportStatus.renderingFile",
														"Rendering your file.",
													)}
												</p>
												{isLightningExportInProgress && exportMessage ? (
													<p className="mt-1 text-[11px] leading-relaxed text-muted-foreground/70">
														{exportMessage}
													</p>
												) : null}
												{isLegacyExportInProgress ? (
													<p className="mt-1 text-[11px] text-muted-foreground/70">
														Export too slow? Cancel and try Lightning
														export!
													</p>
												) : null}
											</div>
											<Button
												type="button"
												variant="outline"
												onClick={handleCancelExport}
												className="h-8 px-3 text-xs"
											>
												{t("common.actions.cancel")}
											</Button>
										</div>
										<ProgressBar
											aria-label={t(
												"editor.exportStatus.exporting",
												"Exporting",
											)}
											isIndeterminate={
												isExportPreparing ||
												isExportSaving ||
												isExportFinalSaveIndeterminate
											}
											value={Math.min(
												isRenderingAudio
													? (exportProgress?.audioProgress ?? 0) * 100
													: (exportFinalizingProgress ??
															exportProgress?.percentage ??
															8),
												100,
											)}
										>
											<ProgressBar.Track>
												<ProgressBar.Fill />
											</ProgressBar.Track>
										</ProgressBar>
										<p className="mt-2 text-xs text-muted-foreground">
											{exportPercentLabel}
										</p>
										{isRenderingAudio ? (
											<p className="mt-1 text-[11px] text-muted-foreground/70">
												{t(
													"editor.export.processingAudioEdits",
													"Processing audio with speed/overlay edits",
												)}
											</p>
										) : exportRenderSpeedLabel ? (
											<p className="mt-1 text-[11px] text-muted-foreground/70">
												{exportRenderSpeedLabel}
											</p>
										) : null}
										{exportRuntimeLabel ? (
											<p className="mt-1 text-[11px] text-muted-foreground/70">
												Path: {exportRuntimeLabel}
											</p>
										) : null}
										{exportNativeSkipLabel ? (
											<p className="mt-1 text-[11px] text-amber-500/80">
												{exportNativeSkipLabel}
											</p>
										) : null}
									</Card>
								) : destination === "local" && isBatchExporting ? (
									<Card className="rounded-none bg-transparent p-5 text-foreground shadow-none">
										<div className="mb-3 flex items-center justify-between gap-3">
											<div>
												<p
													className="text-sm font-semibold text-foreground"
													role="status"
												>
													{t(
														"editor.batchExport.exporting",
														"Exporting clips",
													)}
												</p>
												<p
													className="text-xs text-muted-foreground"
													aria-live="polite"
												>
													{t(
														"editor.batchExport.progress",
														"{{current}} of {{total}} clips",
														{
															current: batchProgress?.current ?? 0,
															total: batchProgress?.total ?? 0,
														},
													)}
												</p>
											</div>
											<Button
												type="button"
												variant="outline"
												onClick={cancelBatchExport}
												className="h-8 px-3 text-xs"
											>
												{t("common.actions.cancel")}
											</Button>
										</div>
										<ProgressBar
											aria-label={t(
												"editor.batchExport.exporting",
												"Exporting clips",
											)}
											value={
												batchProgress && batchProgress.total > 0
													? (batchProgress.current /
															batchProgress.total) *
														100
													: 0
											}
										>
											<ProgressBar.Track>
												<ProgressBar.Fill />
											</ProgressBar.Track>
										</ProgressBar>
									</Card>
								) : destination === "local" && batchSummary ? (
									<Card className="rounded-none bg-transparent p-5 text-foreground shadow-none">
										<p
											className="text-sm font-semibold text-foreground"
											role="status"
										>
											{batchSummary.cancelled
												? t(
														"editor.batchExport.cancelledTitle",
														"Export cancelled",
													)
												: batchSummary.failedCount > 0
													? t(
															"editor.batchExport.partialTitle",
															"Export finished with issues",
														)
													: t(
															"editor.batchExport.completeTitle",
															"All clips exported",
														)}
										</p>
										<p
											className="mt-1 text-xs text-muted-foreground"
											aria-live="polite"
										>
											{t(
												"editor.batchExport.resultSummary",
												"{{completed}} of {{total}} clips saved.",
												{
													completed: batchSummary.completedCount,
													total: batchSummary.items.filter(
														(item) => item.status !== "skipped",
													).length,
												},
											)}
										</p>
										{batchSummary.skippedCount > 0 ? (
											<>
												<p className="mt-1 text-[11px] text-muted-foreground">
													{t(
														"editor.batchExport.skippedSummary",
														"Skipped {{count}} invalid clip(s).",
														{
															count: batchSummary.skippedCount,
														},
													)}
												</p>
												{batchSummary.items
													.filter((item) => item.status === "skipped")
													.map((item) => {
														const reason =
															item.skipReason ?? "invalid-bounds";
														const reasonKey = {
															"invalid-bounds":
																"editor.batchExport.skipReasonInvalidBounds",
															"invalid-speed":
																"editor.batchExport.skipReasonInvalidSpeed",
															"outside-source":
																"editor.batchExport.skipReasonOutsideSource",
														}[reason];
														const fallback = {
															"invalid-bounds":
																"Invalid timeline bounds",
															"invalid-speed":
																"Invalid playback speed",
															"outside-source":
																"Source range is outside the recording",
														}[reason];
														return (
															<p
																key={item.clipId}
																className="mt-1 text-[11px] text-muted-foreground/80"
															>
																{t(
																	"editor.batchExport.clipSkipped",
																	"Clip {{index}} ({{id}}): {{reason}}",
																	{
																		index: item.clipIndex,
																		id: item.clipId,
																		reason: t(
																			reasonKey,
																			fallback,
																		),
																	},
																)}
															</p>
														);
													})}
											</>
										) : null}
										{batchSummary.sidecarWarningCount > 0 ? (
											<p className="mt-1 text-[11px] text-amber-500/80">
												{t(
													"editor.batchExport.sidecarWarning",
													"{{count}} clip(s) saved without caption files.",
													{ count: batchSummary.sidecarWarningCount },
												)}
											</p>
										) : null}
										{batchSummary.items
											.filter((item) => Boolean(item.sidecarWarning))
											.map((item) => (
												<p
													key={`sidecar-${item.clipId}`}
													className="mt-1 text-[11px] text-amber-500/80"
												>
													{t(
														"editor.batchExport.sidecarClipWarning",
														"Clip {{index}} caption sidecar warning: {{message}}",
														{
															index: item.clipIndex,
															message: item.sidecarWarning ?? "",
														},
													)}
												</p>
											))}
										{batchSummary.items
											.filter(
												(item) =>
													item.status === "render-error" ||
													item.status === "write-error",
											)
											.slice(0, 3)
											.map((item) => (
												<p
													key={item.clipId}
													className="mt-1 select-text break-words text-[11px] text-muted-foreground/80"
												>
													{t(
														"editor.batchExport.clipFailed",
														"Clip {{index}}: {{error}}",
														{
															index: item.clipIndex,
															error: item.error ?? "",
														},
													)}
												</p>
											))}
										<div className="mt-4 flex gap-2">
											{batchSummary.failedCount > 0 ? (
												<Button
													type="button"
													onClick={() => {
														const failedItems =
															batchSummary.items.filter(
																(item) =>
																	item.status ===
																		"render-error" ||
																	item.status === "write-error",
															);
														const retainedTemps: Record<
															string,
															string
														> = {};
														const onlyClipIds: string[] = [];
														for (const item of failedItems) {
															onlyClipIds.push(item.clipId);
															if (item.retainedTempPath) {
																retainedTemps[item.clipId] =
																	item.retainedTempPath;
															}
														}

														void handleStartBatchExport({
															onlyClipIds,
															retainedTemps,
															previousItems: batchSummary.items,
														});
													}}
													className="h-8 flex-1 text-xs"
												>
													{t(
														"editor.batchExport.retryFailed",
														"Retry failed clips",
													)}
												</Button>
											) : null}
											<Button
												type="button"
												variant="outline"
												onClick={() => {
													dismissBatchResult();
													handleExportDropdownClose();
												}}
												className="h-8 flex-1 text-xs"
											>
												{t("common.actions.close", "Close")}
											</Button>
										</div>
										{batchError ? (
											<p className="mt-2 select-text break-words text-[11px] text-muted-foreground/80">
												{batchError}
											</p>
										) : null}
									</Card>
								) : exportError ? (
									<Card className="rounded-none bg-transparent p-5 text-foreground shadow-none">
										<p className="text-sm font-semibold text-foreground">
											{t("editor.exportStatus.issue", "Export issue")}
										</p>
										{exportRuntimeLabel ? (
											<p className="mt-1 text-[11px] text-muted-foreground/70">
												Path: {exportRuntimeLabel}
											</p>
										) : null}
										<p className="mt-1 select-text whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
											{exportError}
										</p>
										<div className="mt-4 flex gap-2">
											<Button
												type="button"
												variant="outline"
												className="h-8 text-xs"
												onClick={async () => {
													try {
														await navigator.clipboard.writeText(
															exportError,
														);
														toast.success(
															t(
																"editor.exportStatus.errorCopied",
																"Error copied",
															),
														);
													} catch {
														toast.error(
															t(
																"editor.exportStatus.errorCopyFailed",
																"Couldn't copy. Select the error text and copy it manually.",
															),
														);
													}
												}}
											>
												{t("editor.exportStatus.copyError", "Copy error")}
											</Button>
											<ExportErrorReportButton
												key={exportError}
												error={exportError}
												format={exportFormat}
											/>
											{hasPendingExportSave ? (
												<Button
													type="button"
													onClick={handleRetrySaveExport}
													className="h-8 flex-1 text-xs"
												>
													{t("editor.actions.saveAgain", "Save Again")}
												</Button>
											) : null}
											<Button
												type="button"
												variant="outline"
												onClick={handleExportDropdownClose}
												className="h-8 flex-1 text-xs"
											>
												{t("common.actions.close", "Close")}
											</Button>
										</div>
									</Card>
								) : exportedFilePath ? (
									<Card className="rounded-none bg-transparent p-5 text-foreground shadow-none">
										<p className="text-sm font-semibold text-foreground">
											{t("editor.exportStatus.complete", "Export complete")}
										</p>
										<p className="mt-1 text-xs text-muted-foreground">
											{t(
												"editor.exportStatus.savedSuccessfully",
												"Your file was saved successfully.",
											)}
										</p>
										{exportRuntimeLabel ? (
											<p className="mt-1 text-[11px] text-muted-foreground/70">
												Path: {exportRuntimeLabel}
											</p>
										) : null}
										<p className="mt-3 truncate text-xs text-muted-foreground/70">
											{exportedFilePath.split(/[\\/]/).pop()}
										</p>
										<div className="mt-4 flex gap-2">
											<Button
												type="button"
												onClick={revealExportedFile}
												className="h-8 flex-1 text-xs"
											>
												{t("editor.actions.showInFolder", "Show In Folder")}
											</Button>
											<Button
												type="button"
												variant="outline"
												onClick={handleExportDropdownClose}
												className="h-8 flex-1 text-xs"
											>
												{t("editor.cloud.done")}
											</Button>
										</div>
									</Card>
								) : (
									<>{settingsForm}</>
								)}
							</div>
						</div>
					</motion.div>
				</PopoverContent>
			</Popover>
			{/* Keep the controller and unsaved project's link alive when Publish closes. */}
			{(hasStartedShare || (destination === "link" && publishMenuOpen)) && (
				<CloudShareButton
					inline
					projectPath={props.projectPath}
					projectSourcePath={props.projectSourcePath}
					openedSavedProject={props.openedSavedProject}
					projectRevision={props.projectRevision}
					projectTitle={props.projectTitle}
					prepareFile={props.prepareExportForShare}
					onCancelPrepare={handleCancelExport}
					preparationProgress={exportProgress?.percentage ?? 0}
					authToken={props.authToken}
					accountId={props.accountId}
					onBusyChange={handleShareBusyChange}
					onRequestSignIn={() => {
						setShowExportDropdown(false);
						props.onRequestShareSignIn();
					}}
					onRequestUpgrade={openPricing ? requestSharingUpgrade : undefined}
					inlineContainer={
						publishMenuOpen && destination === "link" ? shareContainer : null
					}
					suppressSuccessToast
				/>
			)}
			{showLocalExportCard && (
				<EditorExportCard
					t={t}
					session={exportSession}
					status={exportStatus}
					format={exportFormat}
					projectTitle={props.projectTitle}
					thumbnail={thumbnail}
					onCancel={handleCancelExport}
					onDismiss={handleExportDropdownClose}
					onRetrySave={handleRetrySaveExport}
					onRevealFile={revealExportedFile}
					onRecordNew={props.onRecordNew}
				/>
			)}
		</>
	);
}
