import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { apiField, apiMessage } from '@webshopify-one/i18n';
import { I18nService } from './i18n.service';

export interface ApiFieldError {
  field: string;
  /** The field's name in the reader's language, for a summary away from the field; "Line 2, Quantity" for lines.1.qty. */
  label: string;
  /** In the reader's language; the API's own English where there is no Tamil for it. */
  message: string;
  /** Set for the errors a screen says in its reader's language. */
  code?: string;
}

/** Normalised API failure: HTTP status, message, optional machine-readable code and field errors. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly errors: ApiFieldError[] = [],
    readonly code?: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly i18n = inject(I18nService);
  private readonly base = '/api/v1';

  get<T>(path: string): Promise<T> {
    return this.run(firstValueFrom(this.http.get<T>(this.base + path, { withCredentials: true })));
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.run(firstValueFrom(this.http.post<T>(this.base + path, body ?? {}, { withCredentials: true })));
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return this.run(firstValueFrom(this.http.patch<T>(this.base + path, body, { withCredentials: true })));
  }

  put<T>(path: string, body: unknown): Promise<T> {
    return this.run(firstValueFrom(this.http.put<T>(this.base + path, body, { withCredentials: true })));
  }

  delete<T>(path: string): Promise<T> {
    return this.run(firstValueFrom(this.http.delete<T>(this.base + path, { withCredentials: true })));
  }

  private async run<T>(request: Promise<T>): Promise<T> {
    try {
      return await request;
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        const body = (error.error ?? {}) as { message?: string | string[]; errors?: Array<Omit<ApiFieldError, 'label'>>; code?: string } & Record<string, unknown>;
        const message = Array.isArray(body.message) ? body.message.join(', ') : (body.message ?? error.message);
        // Said in the reader's language here, once, so that no screen has to.
        const lang = this.i18n.lang();
        const errors = (body.errors ?? []).map((e) => ({ ...e, label: apiField(lang, e.field), message: apiMessage(lang, e.message) ?? e.message }));
        throw new ApiError(error.status, message, errors, typeof body.code === 'string' ? body.code : undefined, body);
      }
      throw error;
    }
  }
}
