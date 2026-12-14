// Catalog of /api/admin routes, read from the Express router itself.
//
// An AI key may only call a route that is guarded by requirePermission (on
// the route or on its sub-router). Routes with no permission check (login,
// profile, sessions, notifications, push…) and session-only routes are never
// reachable with a key, including any route added later without a check.
// The catalog also lists, per key, which endpoints it can use and their
// body schemas, for the MCP "admin_request" tool.
import { zodToJsonSchema } from 'zod-to-json-schema'

// Never reachable with a key, whatever its permissions.
const NEVER = new Set(['/auth', '/users', '/admin-users', '/api-keys', '/notifications', '/push', '/uploads'])

let routes = []

// Express 4 stores a mount path as a regexp like ^\/products\/?(?=\/|$)
function mountPath(layer) {
  const m = layer.regexp?.source.match(/^\^\\\/(.+?)\\\/\?\(\?=\\\/\|\$\)$/)
  return m ? '/' + m[1].replace(/\\\//g, '/') : null
}

function walk(router, prefix, inherited, out) {
  const sets = [...inherited]
  let sessionOnly = false
  for (const layer of router.stack) {
    if (layer.route) {
      const handlers = layer.route.stack.map((s) => s.handle)
      const routeSets = [...sets, ...handlers.filter((h) => h.permissions).map((h) => h.permissions)]
      const schema = handlers.find((h) => h.schema)?.schema || null
      const path = prefix + (layer.route.path === '/' ? '' : layer.route.path) || '/'
      for (const method of Object.keys(layer.route.methods)) {
        if (method === '_all') continue
        out.push({
          method: method.toUpperCase(),
          path,
          regex: new RegExp('^' + path.replace(/:[A-Za-z_]+/g, '[^/]+') + '/?$'),
          permissionSets: routeSets,
          schema,
          keyUsable: !sessionOnly && routeSets.length > 0 && !NEVER.has('/' + path.split('/')[1]),
        })
      }
    } else if (layer.handle?.stack) {
      const mount = mountPath(layer)
      if (mount) walk(layer.handle, prefix + mount, sets, out)
    } else if (layer.handle?.permissions) {
      sets.push(layer.handle.permissions) // router.use(requirePermission(...))
    } else if (layer.handle?.sessionOnly) {
      sessionOnly = true
    }
  }
  return out
}

export function registerAdminRouter(router) {
  routes = walk(router, '', [], [])
}

const findRoute = (method, path) => routes.find((r) => r.method === method && r.regex.test(path))

// May a key call this route at all? (Its permissions are checked by the route.)
export function keyRouteAllowed(method, path) {
  return Boolean(findRoute(method, path)?.keyUsable)
}

// Endpoints this key can actually use, given a permission test.
export function endpointsFor(allows) {
  return routes
    .filter((r) => r.keyUsable && r.permissionSets.every((set) => set.some(allows)))
    .map((r) => ({
      method: r.method,
      path: r.path,
      permission: r.permissionSets.map((s) => s.join(' | ')).join(' + '),
      ...(r.schema ? { body: zodToJsonSchema(r.schema, { target: 'openApi3', $refStrategy: 'none' }) } : {}),
    }))
}

export const routeCount = () => routes.length
