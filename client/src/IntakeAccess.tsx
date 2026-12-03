import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight, Check, CloudUpload, Eye, EyeOff, FileText, Layers3, LockKeyhole, X } from "lucide-react";
import { ApiError, apiRequest, onReviewerSessionRequired } from "./api";
import Workspace from "./Workspace";
import "./IntakeAccess.css";

export default function IntakeAccess() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [workspaceOpened, setWorkspaceOpened] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authPending, setAuthPending] = useState(false);
  const [submission, setSubmission] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => onReviewerSessionRequired(() => {
    setSignedIn(false);
    setAuthError("Your reviewer session ended. Sign in again to continue.");
  }), []);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest("/auth/session", { signal: controller.signal }).then(() => {
      if (controller.signal.aborted) return;
      setWorkspaceOpened(true);
      setSignedIn(true);
    })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (!(error instanceof ApiError && error.status === 401)) {
          setAuthError(error instanceof Error ? error.message : "Could not check your session.");
        }
        setSignedIn(false);
      });
    return () => controller.abort();
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (authPending) return;
    const { username, password } = Object.fromEntries(new FormData(event.currentTarget));
    setAuthError("");
    setAuthPending(true);
    try {
      await apiRequest("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      await apiRequest("/auth/session");
      setWorkspaceOpened(true);
      setSignedIn(true);
      setShowPassword(false);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Could not sign in.");
    } finally {
      setAuthPending(false);
    }
  }

  async function signOut() {
    setAuthError("");
    setAuthPending(true);
    try {
      await apiRequest("/auth/logout", { method: "POST" });
      setWorkspaceOpened(false);
      setSignedIn(false);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Could not sign out.");
    } finally {
      setAuthPending(false);
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploading || !file) return;
    const body = new FormData();
    body.append("file", file);
    setUploadError("");
    setSubmission("");
    setUploading(true);
    try {
      const { submissionId } = await apiRequest<{ submissionId: string }>("/documents", {
        method: "POST", body,
      });
      setSubmission(submissionId);
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Could not upload the PDF.");
    } finally {
      setUploading(false);
    }
  }

  function chooseFile(files: FileList | null) {
    setUploadError("");
    setSubmission("");
    setFile(null);
    if (!files?.length) return;
    const selected = files[0];
    if (files.length !== 1 || !selected.name.toLowerCase().endsWith(".pdf") || !selected.size) {
      setUploadError("Choose one nonempty PDF.");
    } else if (selected.size > 10 * 1024 * 1024) {
      setUploadError("Choose a PDF that is 10 MB or smaller.");
    } else {
      setFile(selected);
    }
  }

  return <>
    {workspaceOpened && <div hidden={!signedIn}>
      {signedIn && authError && <p role="alert">{authError}</p>}
      <Workspace onSignOut={() => void signOut()} signingOut={authPending} />
    </div>}
    {!signedIn && <div className="intake-entry">
      <header className="intake-masthead">
        <div className="intake-brand"><span><Layers3 size={19} aria-hidden="true" /></span>TestSuit AI</div>
      </header>
      <main className="intake-main">
        <section className="intake-intro" aria-labelledby="intake-title">
          <div>
            <h1 id="intake-title">Document <em>intake.</em></h1>
            <p>Send your requirements as a PDF, or sign in to review submissions.</p>
          </div>
          <div className="intake-illustration" aria-hidden="true">
            <div className="intake-paper intake-paper-back" />
            <div className="intake-paper intake-paper-front"><FileText size={34} strokeWidth={1.5} /></div>
          </div>
        </section>
        <div className="intake-grid">
          <form className="intake-card intake-upload" onSubmit={(event) => void upload(event)}>
            <h2>Submit a PDF</h2>
            <p>Anyone can submit a document for review.</p>
            <div className={`intake-drop${dragging ? " is-dragging" : ""}`}
              onDragOver={(event) => { event.preventDefault(); if (!uploading) setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                if (!uploading) chooseFile(event.dataTransfer.files);
              }}>
              <input ref={fileInput} type="file" accept=".pdf,application/pdf" hidden
                onChange={(event) => chooseFile(event.target.files)} />
              <button type="button" className="intake-picker" disabled={uploading}
                onClick={() => {
                  if (fileInput.current) fileInput.current.value = "";
                  fileInput.current?.click();
                }}>
                <span className="intake-drop-icon"><CloudUpload size={23} aria-hidden="true" /></span>
                <strong>Choose a PDF or drag it here</strong>
                <span>One PDF per submission, up to 10 MB</span>
              </button>
            </div>
            {file && <div className="intake-file">
              <FileText size={17} aria-hidden="true" /><span>{file.name}</span>
              <button type="button" aria-label="Remove PDF" disabled={uploading} onClick={() => setFile(null)}><X size={16} /></button>
            </div>}
            <button className="intake-action intake-upload-action" type="submit" disabled={!file || uploading}>
              {uploading ? "Uploading…" : "Upload PDF"} <ArrowRight size={17} aria-hidden="true" />
            </button>
            {submission && <div className="intake-receipt" role="status">
              <Check size={18} aria-hidden="true" /><div><strong>PDF received</strong><small>Reference {submission}</small></div>
            </div>}
            {uploadError && <p className="intake-error" role="alert">{uploadError}</p>}
          </form>
          <form className="intake-card intake-reviewer" onSubmit={(event) => void signIn(event)}>
            <span className="intake-reviewer-icon"><LockKeyhole size={19} aria-hidden="true" /></span>
            <h2>Reviewer sign-in</h2>
            <p>Open your workspace to review PDFs and manage forms.</p>
            <label htmlFor="reviewer-username">Username</label>
            <input id="reviewer-username" name="username" autoComplete="username" required />
            <label htmlFor="reviewer-password">Password</label>
            <div className="intake-password">
              <input id="reviewer-password" name="password" type={showPassword ? "text" : "password"}
                autoComplete="current-password" required />
              <button type="button" aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword(!showPassword)}>
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
            <button className="intake-action intake-sign-in" type="submit" disabled={authPending || signedIn === null}>
              {authPending ? "Signing in…" : "Sign in"} <ArrowRight size={17} aria-hidden="true" />
            </button>
            {authError && <p className="intake-error" role="alert">{authError}</p>}
          </form>
        </div>
      </main>
    </div>}
  </>;
}
