import { ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { AnyEditor, TransactionOptions } from '../editor.js';
import type { ElementId } from '../model/ids.js';

/** The part of the editor this module calls itself. */
type HostEditor = EditorSlice<{
  elements: 'get';
  permissions: 'can';
  transact: true;
  viewport: 'centerOn';
}>;
/** Handed to extensions: link scheme handlers receive the full editor. */
type ExtensionEditor = AnyEditor;

export type LinkOpenSource = 'api' | 'pointer' | 'badge' | 'keyboard';

export interface LinkOpenContext {
  readonly editor: AnyEditor;
  readonly elementId?: ElementId;
  readonly source: LinkOpenSource;
}

export interface LinkSchemeHandler {
  open(url: string, context: LinkOpenContext): void;
  /** Whether this handler can open `url` for the current user; links that cannot open stay inert. */
  canOpen?(url: string, context: LinkOpenContext): boolean;
}

export interface LinkOpenEvent {
  readonly url: string;
  readonly scheme: string;
  readonly elementId?: ElementId;
  readonly source: LinkOpenSource;
}

/** How links to elements of the current document are written and recognized. */
export interface ElementLinkFormat {
  /** URL that points at `id`, or `undefined` when none can be made. */
  toUrl(id: ElementId): string | undefined;
  /** The element id a URL points at, or `undefined` when it is not an element link. */
  parse(url: string): string | undefined;
}

/** The parts of the WHATWG `URL` class used here (core builds without DOM typings). */
interface ParsedUrl {
  readonly origin: string;
  readonly pathname: string;
  readonly protocol: string;
  readonly searchParams: {
    get(name: string): string | null;
    set(name: string, value: string): void;
  };
  toString(): string;
}

type UrlConstructor = new (url: string, base?: string | ParsedUrl) => ParsedUrl;

/** `new URL(...)` from the runtime, or `undefined` when unavailable or invalid. */
function parseUrl(url: string, base?: ParsedUrl): ParsedUrl | undefined {
  const Url: unknown = Reflect.get(globalThis, 'URL');

  if (typeof Url !== 'function') {
    return undefined;
  }

  try {
    return new (Url as UrlConstructor)(url, base);
  } catch {
    return undefined;
  }
}

/** The current page URL in a browser; `undefined` elsewhere. */
function pageUrl(): ParsedUrl | undefined {
  const location: unknown = Reflect.get(globalThis, 'location');
  const href =
    location !== null && typeof location === 'object' ? Reflect.get(location, 'href') : undefined;
  return typeof href === 'string' ? parseUrl(href) : undefined;
}

/**
 * Default element links, like Excalidraw's "Copy link to object": the current page with
 * `?element=<id>` (other query parameters and the hash are kept). A URL counts as an element
 * link when it has the same origin and path as the current page and an `element` parameter.
 */
export const pageElementLinks: ElementLinkFormat = {
  toUrl: (id) => {
    const url = pageUrl();

    if (url === undefined || !/^https?:$/.test(url.protocol)) {
      return undefined;
    }

    url.searchParams.set('element', id);
    return url.toString();
  },
  parse: (value) => {
    const page = pageUrl();

    const url = page === undefined ? undefined : parseUrl(value, page);

    return url !== undefined &&
      page !== undefined &&
      url.origin === page.origin &&
      url.pathname === page.pathname
      ? (url.searchParams.get('element') ?? undefined)
      : undefined;
  },
};

export interface LinksApi {
  /** The element's link when it is a string. */
  get(id: ElementId): string | undefined;
  /** Sets or clears a link in an ordinary transaction (needs `core.edit.content`). */
  set(id: ElementId, url: string | undefined, options?: TransactionOptions): void;
  /**
   * Handles a URL scheme (without `:`), and allows it. `''` handles scheme-less (relative) links.
   * Replaces the default `http`/`https`/`mailto` opener when registered for those schemes.
   */
  registerScheme(scheme: string, handler: LinkSchemeHandler): () => void;
  setAllowedSchemes(schemes: readonly string[]): void;
  allowedSchemes(): readonly string[];
  /** Lower-case scheme of a URL, or `''` for a relative link. */
  schemeOf(url: string): string;
  /** Allowed scheme and never `javascript:`, `data:`, `vbscript:` or `file:`. */
  isAllowed(url: string): boolean;
  canOpen(url: string, options?: { readonly elementId?: ElementId }): boolean;
  /**
   * Opens an element's link or a URL through its scheme handler; `false` when blocked. A link
   * to an element of this document (see `elementOf`) centers the view on that element (without selecting it)
   * on it instead.
   */
  open(
    target: ElementId | { readonly url: string },
    options?: { readonly source?: LinkOpenSource },
  ): boolean;
  /** A shareable URL that points at an element ("Copy link to object"), if one can be made. */
  elementUrl(id: ElementId): string | undefined;
  /** The element of this document a URL points at, when it exists and is viewable. */
  elementOf(url: string): ElementId | undefined;
  /** Replaces the element link format (default `pageElementLinks`); `undefined` restores it. */
  setElementLinks(format: ElementLinkFormat | undefined): void;
}

export const MAX_LINK_LENGTH = 2_048;
const BLOCKED_SCHEMES = new Set(['javascript', 'data', 'vbscript', 'file']);
const DEFAULT_SCHEMES = ['http', 'https', 'mailto'] as const;
const SCHEME_PATTERN = /^([a-z][a-z0-9+.-]*):/i;

const browserOpener: LinkSchemeHandler = {
  open: (url) => {
    const open: unknown = Reflect.get(globalThis, 'open');

    if (typeof open === 'function') {
      Reflect.apply(open, globalThis, [url, '_blank', 'noopener,noreferrer']);
    }
  },
};

export class LinkController {
  readonly api: LinksApi;
  #allowed = new Set<string>(DEFAULT_SCHEMES);
  readonly #handlers = new Map<string, LinkSchemeHandler>();
  #elementLinks: ElementLinkFormat = pageElementLinks;

  readonly #host: EditingHost<HostEditor, ExtensionEditor>;

  constructor(host: EditingHost<HostEditor, ExtensionEditor>) {
    this.#host = host;
    this.api = {
      get: (id) => {
        const element = host.editor.elements.get(id);
        return typeof element?.link === 'string' ? element.link : undefined;
      },
      set: (id, url, options) => {
        if (url !== undefined) {
          this.#assertValid(url);
        }

        host.editor.transact((transaction) => transaction.elements.update(id, { link: url }), {
          label: url === undefined ? 'Remove link' : 'Edit link',
          ...options,
        });
      },
      registerScheme: (scheme, handler) => {
        const key = scheme.toLowerCase();

        if (key !== '' && !/^[a-z][a-z0-9+.-]*$/.test(key)) {
          throw new ValidationError(`"${scheme}" is not a valid URL scheme.`);
        }

        if (BLOCKED_SCHEMES.has(key)) {
          throw new ValidationError(`The "${key}" scheme cannot be allowed.`);
        }

        this.#handlers.set(key, handler);
        this.#allowed.add(key);
        return () => {
          if (this.#handlers.get(key) === handler) {
            this.#handlers.delete(key);
          }
        };
      },
      setAllowedSchemes: (schemes) => {
        this.#allowed = new Set(
          schemes.map((scheme) => scheme.toLowerCase()).filter((s) => !BLOCKED_SCHEMES.has(s)),
        );
      },
      allowedSchemes: () => [...this.#allowed].sort(),
      schemeOf: (url) => this.#schemeOf(url),
      isAllowed: (url) => this.#isAllowed(url),
      canOpen: (url, options = {}) =>
        this.#canOpen(url, {
          editor: host.extensionEditor,
          source: 'api',
          ...(options.elementId === undefined ? {} : { elementId: options.elementId }),
        }),
      open: (target, options = {}) => {
        const elementId = typeof target === 'string' ? target : undefined;
        const url = typeof target === 'string' ? this.api.get(target) : target.url;

        if (url === undefined) {
          return false;
        }

        const context: LinkOpenContext = {
          editor: host.extensionEditor,
          source: options.source ?? 'api',
          ...(elementId === undefined ? {} : { elementId }),
        };
        const linked = this.#linkedElement(url);

        // Links to elements of this document navigate inside the canvas, not to a new tab.
        if (linked !== undefined) {
          host.emit('link.open', {
            url,
            scheme: this.#schemeOf(url),
            source: context.source,
            ...(elementId === undefined ? {} : { elementId }),
          });
          this.#reveal(linked);
          return true;
        }

        if (!this.#canOpen(url, context)) {
          return false;
        }

        const scheme = this.#schemeOf(url);
        host.emit('link.open', {
          url,
          scheme,
          source: context.source,
          ...(elementId === undefined ? {} : { elementId }),
        });

        try {
          this.#handlerFor(scheme)?.open(url, context);
        } catch (error) {
          host.report(error, `link scheme:${scheme}`);
          return false;
        }

        return true;
      },
      elementUrl: (id) => {
        if (host.editor.elements.get(id) === undefined) {
          return undefined;
        }

        try {
          return this.#elementLinks.toUrl(id);
        } catch (error) {
          host.report(error, 'element link format');
          return undefined;
        }
      },
      elementOf: (url) => this.#linkedElement(url),
      setElementLinks: (format) => {
        this.#elementLinks = format ?? pageElementLinks;
      },
    };
  }

  /** The existing, viewable element `url` points at, if it is an element link. */
  #linkedElement(url: string): ElementId | undefined {
    if (BLOCKED_SCHEMES.has(this.#schemeOf(url))) {
      return undefined;
    }

    let parsed: string | undefined;

    try {
      parsed = this.#elementLinks.parse(url);
    } catch (error) {
      this.#host.report(error, 'element link format');
      return undefined;
    }

    if (parsed === undefined) {
      return undefined;
    }

    const id = parsed as ElementId;
    const editor = this.#host.editor;
    return editor.elements.get(id) !== undefined && editor.permissions.can('core.view', id)
      ? id
      : undefined;
  }

  /** Centers the view on the element, like Excalidraw; the selection stays as it is. */
  #reveal(id: ElementId): void {
    this.#host.editor.viewport.centerOn(id, { animate: {} }).catch((error: unknown) => {
      this.#host.report(error, 'element link');
    });
  }

  #schemeOf(url: string): string {
    const trimmed = [...url.trim()].filter((char) => char.charCodeAt(0) > 0x1f).join('');
    return SCHEME_PATTERN.exec(trimmed)?.[1]?.toLowerCase() ?? '';
  }

  #isAllowed(url: string): boolean {
    if (url.length === 0 || url.length > MAX_LINK_LENGTH) {
      return false;
    }

    const scheme = this.#schemeOf(url);
    return !BLOCKED_SCHEMES.has(scheme) && this.#allowed.has(scheme);
  }

  #handlerFor(scheme: string): LinkSchemeHandler | undefined {
    return (
      this.#handlers.get(scheme) ??
      ((DEFAULT_SCHEMES as readonly string[]).includes(scheme) ? browserOpener : undefined)
    );
  }

  #canOpen(url: string, context: LinkOpenContext): boolean {
    if (this.#linkedElement(url) !== undefined) {
      return true;
    }

    if (!this.#isAllowed(url)) {
      return false;
    }

    const handler = this.#handlerFor(this.#schemeOf(url));

    if (handler === undefined) {
      return false;
    }

    try {
      return handler.canOpen?.(url, context) ?? true;
    } catch (error) {
      this.#host.report(error, `link scheme:${this.#schemeOf(url)}`);
      return false;
    }
  }

  #assertValid(url: string): void {
    if (url.length > MAX_LINK_LENGTH) {
      throw new ValidationError(`Links are limited to ${MAX_LINK_LENGTH} characters.`);
    }

    if (!this.#isAllowed(url) && this.#linkedElement(url) === undefined) {
      const scheme = this.#schemeOf(url);
      throw new ValidationError(
        scheme === ''
          ? 'Relative links need a handler registered for the "" scheme.'
          : `The "${scheme}" link scheme is not allowed.`,
      );
    }
  }
}
