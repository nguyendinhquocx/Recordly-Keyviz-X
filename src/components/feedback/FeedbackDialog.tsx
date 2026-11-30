import { Button, Checkbox, Description, Form, Label, TextArea, TextField } from "@heroui/react";
import { Check, Paperclip } from "@phosphor-icons/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRecordlyAuth } from "@/components/auth/useRecordlyAuth";
import { ErrorReportButton } from "@/components/feedback/ErrorReportButton";
import {
	DiscordIcon,
	openExternalLink,
	RECORDLY_DISCORD_URL,
} from "@/components/feedback/FeedbackLinks";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { ChatDots, File, X } from "@/components/ui/icons";
import { useI18n } from "@/contexts/I18nContext";
import { feedbackDiagnostics } from "@/lib/feedback/diagnostics";
import {
	feedbackErrorMessage,
	submitFeedback,
	validateAttachments,
} from "@/lib/feedback/submitFeedback";

import styles from "./FeedbackDialog.module.css";

const sentiments = [
	{ value: "loving", emoji: "🥰", label: "Loving" },
	{ value: "neutral", emoji: "😐", label: "Neutral" },
	{ value: "angry", emoji: "🙁", label: "Frowning" },
] as const;

export function FeedbackDialog({
	className,
	showLabel = true,
	onSignIn,
	open: controlledOpen,
	onOpenChange,
	hideTrigger = false,
}: {
	className?: string;
	showLabel?: boolean;
	onSignIn?: () => void;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	hideTrigger?: boolean;
}) {
	const auth = useRecordlyAuth();
	const { t } = useI18n();
	const [open, setOpen] = useState(false);
	const [subject, setSubject] = useState("");
	const [message, setMessage] = useState("");
	const [files, setFiles] = useState<File[]>([]);
	const [error, setError] = useState("");
	const [sending, setSending] = useState(false);
	const [uploadProgress, setUploadProgress] = useState<number | null>(null);
	const [replyAccountId, setReplyAccountId] = useState<string>();
	const allowReply = Boolean(user?.email && replyAccountId === userId);
	const [receipt, setReceipt] = useState<{
		userId: string;
		allowReply: boolean;
		replyEmail?: string;
	}>();
	const sent = receipt?.userId === userId ? receipt : undefined;
	const sentHeading = useRef<HTMLHeadingElement>(null);
	const sendingRef = useRef(false);
	const picker = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (!open) return;
		setReceipt(undefined);
		setReplyAccountId(undefined);
		if (userId) {
			const draft = getFeedbackDraft(userId);
			// Spaces in a saved draft suppress the native placeholder despite looking empty.
			if (draft.message.length > 0 && !draft.message.trim()) {
				updateFeedbackDraft(userId, { message: "" });
			}
		}
	}, [open, userId]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset submission feedback when the signed-in account changes.
	useEffect(() => {
		setError("");
	}, [userId]);
	useEffect(() => {
		if (open && sent) sentHeading.current?.focus();
	}, [open, sent]);
	function addFiles(incoming: File[]) {
		const next = [...files, ...incoming];
		const issue = validateAttachments(next);
		if (issue) {
			setError(issue);
			return;
		}
		setFiles(next);
		setError("");
	}
	return (
		<Dialog
			open={open}
			onOpenChange={(value) => {
				if (sendingRef.current) return;
				setOpen(value);
			}}
		>
			<DialogTrigger asChild>
				<Button variant="ghost" size="sm" className={className} aria-label={t("editor.feedback.trigger", "Feedback")}>
					<ChatDots className="size-4" />
					{showLabel ? t("editor.feedback.trigger", "Feedback") : null}
				</Button>
			</DialogTrigger>
			<DialogContent className="max-w-sm max-h-[90vh] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>
						{sent
							? t("editor.feedback.sentTitle", "Thanks for your feedback")
							: t("editor.feedback.sendTitle", "Send feedback")}
					</DialogTitle>
				</DialogHeader>
				{sent ? (
					<Button onPress={() => setOpen(false)}>{t("common.actions.done", "Done")}</Button>
				) : !auth.user ? (
					<div className="flex flex-col gap-4">
						<Description>{t("editor.feedback.signInToSubmit", "Sign in to send feedback.")}</Description>
						{onSignIn ? (
							<Button
								onPress={() => {
									setOpen(false);
									onSignIn();
								}}
							>
								{t("editor.cloud.signIn", "Sign in")}
							</Button>
						) : (
							<Description>{t("editor.feedback.openHomeToSignIn", "Open Home to sign in.")}</Description>
						)}
					</div>
				) : (
					<Form
						className={styles.form}
						onSubmit={async (event) => {
							event.preventDefault();
							if (sendingRef.current) return;
							if (!subject.trim() || !message.trim()) {
								setError(t("editor.feedback.needSubjectAndDescription", "Add a subject and description."));
								return;
							}
							sendingRef.current = true;
							setSending(true);
							setError("");
							const operation = beginAppOperation("feedback.send");
							try {
								operation.step("collect-diagnostics");
								const logs = await collectFeedbackDiagnostics();
								operation.step("submit");
								const replyEmail = await submitFeedback({
									title: `${sentiments.find((item) => item.value === sentiment)?.emoji ?? ""} ${message}`,
									subject: "other",
									message,
									files,
									logs,
									replyForAccountId: allowReply ? user.id : undefined,
									onUploadProgress: setUploadProgress,
								});
								operation.finish("succeeded");
								setReceipt({ userId: user.id, allowReply, replyEmail });
								updateFeedbackDraft(user.id, {
									sentiment: DEFAULT_FEEDBACK_SENTIMENT,
									message: "",
									files: [],
								});
							} catch (error) {
								operation.finish("failed");
								setError(feedbackErrorMessage(error));
							} finally {
								sendingRef.current = false;
								setSending(false);
								setUploadProgress(null);
							}
						}}
					>
						<div
							role="group"
							aria-label={t("common.feedback.sentiment", "How do you feel?")}
							className={styles.sentiments}
						>
							<Label>{t("editor.feedback.subjectLabel", "Subject")}</Label>
							<Input
								maxLength={160}
								placeholder={t(
									"editor.feedback.subjectPlaceholder",
									"What’s on your mind?",
								)}
							/>
						</TextField>
						<TextField
							name="description"
							aria-label={t("common.feedback.description", "Description")}
							isRequired
							isDisabled={sending}
							value={message}
							onChange={(value) => {
								setMessage(value);
								setError("");
							}}
							className="w-full"
						>
							<Label>{t("editor.feedback.descriptionLabel", "Description")}</Label>
							<TextArea
								maxLength={10000}
								rows={5}
								className="resize-y"
								placeholder={t("editor.feedback.descriptionPlaceholder", "Tell us more…")}
								onPaste={(event) => {
									const pasted = Array.from(event.clipboardData.files);
									if (pasted.length) {
										event.preventDefault();
										addFiles(pasted);
									}
								}}
							/>
						</TextField>
						<input
							ref={picker}
							type="file"
							multiple
							hidden
							disabled={sending}
							aria-label={t("editor.feedback.attachFiles", "Attach files")}
							onChange={(event) => {
								addFiles(Array.from(event.target.files ?? []));
								event.target.value = "";
							}}
						/>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							className={styles.attach}
							isDisabled={sending}
							onPress={() => picker.current?.click()}
						>
							<File className="size-4" />
							{t("editor.feedback.attachFiles", "Attach files")}
						</Button>
						{files.length > 0 && (
							<div className="flex flex-col gap-1">
								{files.map((file, index) => (
									<div
										key={`${file.name}-${index}`}
										className={styles.attachment}
									>
										<span className="min-w-0 flex-1 truncate">{file.name}</span>
										<Button
											type="button"
											isIconOnly
											size="sm"
											variant="ghost"
											isDisabled={sending}
											aria-label={t("editor.feedback.removeFileAria", undefined, { name: file.name })}
											onPress={() =>
												setFiles(files.filter((_, i) => i !== index))
											}
										>
											<X className="size-3" />
										</Button>
									</div>
								))}
							</div>
						)}
						<Description className="text-xs">
							{t(
								"editor.feedback.diagnosticsNote",
								"Diagnostics will be sent along with your feedback.",
							)}
						</Description>
						{user.email && (
							<Checkbox
								variant="secondary"
								isSelected={allowReply}
								isDisabled={sending}
								onChange={(checked) =>
									setReplyAccountId(checked ? userId : undefined)
								}
							>
								<Checkbox.Content>
									<Checkbox.Control className={styles.replyControl}>
										<Checkbox.Indicator />
									</Checkbox.Control>
									<Label className="text-xs leading-relaxed">
										{t(
											"common.feedback.allowReply",
											"Reply to my feedback (shares email)",
										)}
									</Label>
								</Checkbox.Content>
							</Checkbox>
						)}
						{uploadProgress !== null && (
							<progress
								className="w-full"
								aria-label={t("common.feedback.attachFiles", "Attach files")}
								value={uploadProgress}
								max={100}
							/>
						)}
						{error && (
							<Description role="alert" className="text-danger">
								{error} <ErrorReportButton error={error} />
							</Description>
						)}
						<Button type="submit" isDisabled={sending} className="w-full">
							{sending
							? t("editor.feedback.sending", "Sending…")
							: t("editor.feedback.sendTitle", "Send feedback")}
						</Button>
					</Form>
				)}
			</DialogContent>
		</Dialog>
	);
}
