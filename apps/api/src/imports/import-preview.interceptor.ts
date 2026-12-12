import {
  BadRequestException, CallHandler, ExecutionContext, HttpException, HttpStatus, Injectable, Logger,
  NestInterceptor, PayloadTooLargeException, UnauthorizedException
} from "@nestjs/common";
import type { CacheImportPreviewResult } from "@geostats/shared";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Options } from "multer";
import { defer, lastValueFrom } from "rxjs";
import type { AuthenticatedRequest } from "../auth/auth.guard";
import { uploadMaxBytes } from "./import-storage";

const previewDirectory = Symbol("previewDirectory");
type PreviewRequest = AuthenticatedRequest & { [previewDirectory]?: string };

const MAX_ACTIVE_PREVIEWS = 2;
const PREVIEW_WINDOW_MS = 60_000;
const MAX_PREVIEWS_PER_WINDOW = 12;
const MAX_PREVIEW_BYTES = 50 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 60_000;

export const previewUploadOptions = {
  limits: { fileSize: Math.min(uploadMaxBytes(), MAX_PREVIEW_BYTES), files: 1, fields: 1, fieldSize: 16 },
  storage: {
    _handleFile(request, file, callback) {
      const directory = (request as PreviewRequest)[previewDirectory];
      if (!directory) return callback(new Error("Preview upload was not admitted"));
      const path = join(directory, "file");
      const output = createWriteStream(path, { flags: "wx", mode: 0o600 });
      const upload = new AbortController();
      const cancelUpload = () => upload.abort();
      request.once("aborted", cancelUpload);
      if (request.aborted) cancelUpload();
      let sourceFailed = false;
      file.stream.once("error", () => { sourceFailed = true; });
      void pipeline(file.stream, output, { signal: upload.signal }).then(
        () => callback(null, { path, size: output.bytesWritten }),
        (error: Error) => {
          // Multer already accounts for an error emitted by the file stream.
          if (!sourceFailed) callback(error);
        }
      ).finally(() => request.off("aborted", cancelUpload));
    },
    _removeFile(_request, file, callback) {
      void rm(file.path, { force: true }).then(() => callback(null), callback);
    }
  }
} satisfies Options;

@Injectable()
export class ImportPreviewInterceptor implements NestInterceptor {
  private readonly logger = new Logger(ImportPreviewInterceptor.name);
  private readonly active = new Set<string>();
  private readonly attempts = new Map<string, { count: number; expiresAt: number }>();

  intercept(context: ExecutionContext, next: CallHandler) {
    return defer(() => this.admit(context, next));
  }

  private async admit(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<PreviewRequest>();
    const userId = request.user?.id;
    if (!userId) throw new UnauthorizedException("Authentication required");
    if (this.active.has(userId)) {
      throw new HttpException("You already have a preview in progress.", HttpStatus.TOO_MANY_REQUESTS);
    }
    if (this.active.size >= MAX_ACTIVE_PREVIEWS) {
      // Preserve the import path without admitting another upload or parser.
      return { previewUnavailable: true } satisfies CacheImportPreviewResult;
    }
    this.countAttempt(userId);
    this.active.add(userId);

    const uploadDeadline = setTimeout(() => {
      if (!request.complete) request.destroy();
    }, UPLOAD_TIMEOUT_MS).unref();
    try {
      request[previewDirectory] = await mkdtemp(join(tmpdir(), "geostats-import-preview-"));
      if (request.aborted) throw new BadRequestException("Preview upload was interrupted");
      return await lastValueFrom(next.handle());
    } catch (error) {
      if (error instanceof PayloadTooLargeException && uploadMaxBytes() > MAX_PREVIEW_BYTES) {
        return { previewUnavailable: true } satisfies CacheImportPreviewResult;
      }
      throw error;
    } finally {
      clearTimeout(uploadDeadline);
      const directory = request[previewDirectory];
      if (directory) {
        await rm(directory, { recursive: true, force: true }).catch((error: unknown) => {
          this.logger.error("Could not remove an import preview upload", error);
        });
      }
      this.active.delete(userId);
    }
  }

  private countAttempt(userId: string) {
    const now = Date.now();
    let window = this.attempts.get(userId);
    if (!window || now >= window.expiresAt) {
      const freshWindow = { count: 0, expiresAt: now + PREVIEW_WINDOW_MS };
      this.attempts.set(userId, freshWindow);
      setTimeout(() => {
        if (this.attempts.get(userId) === freshWindow) this.attempts.delete(userId);
      }, PREVIEW_WINDOW_MS).unref();
      window = freshWindow;
    }
    if (window.count >= MAX_PREVIEWS_PER_WINDOW) {
      throw new HttpException("Too many import previews. Try again in a minute.", HttpStatus.TOO_MANY_REQUESTS);
    }
    window.count += 1;
  }
}
