import type { RouteHandler } from './types.ts';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD' | 'OPTIONS';

export interface RouteMatch {
  handler: RouteHandler;
  params: Record<string, string>;
}

interface RouteEntry {
  method: HttpMethod;
  pattern: RegExp;
  paramNames: string[];
  handler: RouteHandler;
}

const REGEX_META = /[.*+?^${}()|[\]\\]/;

export class Router {
  private routes: RouteEntry[] = [];
  private literalRoutes = new Map<HttpMethod, Map<string, RouteEntry>>();
  private dynamicRoutes = new Map<HttpMethod, RouteEntry[]>();

  add(method: HttpMethod, pathPattern: string, handler: RouteHandler): void {
    const paramNames: string[] = [];
    const normalizedPattern = pathPattern.length > 1 && pathPattern.endsWith('/')
      ? pathPattern.slice(0, -1)
      : pathPattern;

    const regexStr = normalizedPattern.replace(/:([a-zA-Z0-9_]+)/g, (_, name) => {
      paramNames.push(name);
      return '([^/]+)';
    });
    const pattern = new RegExp(`^${regexStr}$`);
    const methodKey = method.toUpperCase() as HttpMethod;
    const route: RouteEntry = {
      method: methodKey,
      pattern,
      paramNames,
      handler,
    };
    const isDynamic = paramNames.length > 0 || REGEX_META.test(normalizedPattern);

    if (isDynamic) {
      const dynamic = this.dynamicRoutes.get(methodKey);
      if (dynamic) {
        dynamic.push(route);
      } else {
        this.dynamicRoutes.set(methodKey, [route]);
      }
    } else {
      // A literal fast path is only valid if no earlier dynamic route for this
      // method can match it; earlier identical literals keep first precedence.
      const earlierDynamic = this.dynamicRoutes.get(methodKey);
      let shadowed = false;
      if (earlierDynamic) {
        for (const dynamicRoute of earlierDynamic) {
          if (dynamicRoute.pattern.test(normalizedPattern)) {
            shadowed = true;
            break;
          }
        }
      }

      if (!shadowed) {
        let literal = this.literalRoutes.get(methodKey);
        if (!literal) {
          literal = new Map();
          this.literalRoutes.set(methodKey, literal);
        }
        if (!literal.has(normalizedPattern)) {
          literal.set(normalizedPattern, route);
        }
      }
    }

    this.routes.push(route);
  }

  get(path: string, handler: RouteHandler): void { this.add('GET', path, handler); }
  post(path: string, handler: RouteHandler): void { this.add('POST', path, handler); }
  put(path: string, handler: RouteHandler): void { this.add('PUT', path, handler); }
  delete(path: string, handler: RouteHandler): void { this.add('DELETE', path, handler); }

  match(method: string, pathname: string): RouteMatch | null {
    const upperMethod = method.toUpperCase() as HttpMethod;
    const normalizedPath = pathname.length > 1 && pathname.endsWith('/')
      ? pathname.slice(0, -1)
      : pathname;

    const literalRoute = this.literalRoutes.get(upperMethod)?.get(normalizedPath);
    if (literalRoute) {
      return { handler: literalRoute.handler, params: {} };
    }

    for (const route of this.routes) {
      if (route.method !== upperMethod) continue;
      const match = normalizedPath.match(route.pattern);
      if (match) {
        const params: Record<string, string> = {};
        route.paramNames.forEach((name, i) => {
          params[name] = decodeURIComponent(match[i + 1]);
        });
        return { handler: route.handler, params };
      }
    }
    return null;
  }
}
