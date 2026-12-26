// OpenAPI 3.1 document for the public REST API (TASK 05.3/05.20). Served at
// GET /api/openapi. A test asserts every path here maps to a real handler
// file and vice versa, so the spec cannot silently drift from the code.

const err = { description: 'Error (stable code + message)' };
const listEnvelope = {
  type: 'object',
  properties: {
    data: { type: 'array', items: { type: 'object' } },
    pagination: {
      type: 'object',
      properties: {
        limit: { type: 'integer' }, offset: { type: 'integer' }, total: { type: 'integer' },
      },
    },
  },
};
const itemEnvelope = { type: 'object', properties: { data: { type: 'object' } } };
const secured = [{ ApiKeyAuth: [] }];

export function buildOpenApiSpec() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'ResolveAI Public REST API',
      version: '1.0.0',
      description:
        'Workspace-scoped REST API authenticated with scoped API keys (SHA-256 hashed at rest, revocable, expirable). ' +
        'Keys carry least-privilege scopes (agents:read, conversations:read|write, messages:write, tickets:read|write, knowledge:read, metrics:read) ' +
        'and can never administer the workspace. Mutations emit signed webhook events (see /api/integrations). ' +
        'Creates accept an Idempotency-Key header; replays return the original resource with 200 and Idempotent-Replay: true.',
    },
    servers: [{ url: '/api/v1', description: 'This deployment' }],
    security: [{ ApiKeyAuth: [] }],
    components: {
      securitySchemes: {
        ApiKeyAuth: { type: 'http', scheme: 'bearer', description: 'Authorization: Bearer rw_live_...' },
      },
      parameters: {
        Limit: { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
        Offset: { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
        IdempotencyKey: { name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string' } },
      },
      responses: {
        Unauthorized: { ...err },
        Forbidden: { ...err },
        NotFound: { ...err },
      },
    },
    paths: {
      '/agents': {
        get: {
          summary: 'List agents',
          security: secured,
          parameters: [{ $ref: '#/components/parameters/Limit' }, { $ref: '#/components/parameters/Offset' }],
          responses: { 200: { description: 'Agent list', content: { 'application/json': { schema: listEnvelope } } }, 401: { $ref: '#/components/responses/Unauthorized' }, 403: { $ref: '#/components/responses/Forbidden' } },
        },
      },
      '/agents/{id}': {
        get: {
          summary: 'Get an agent',
          security: secured,
          responses: { 200: { description: 'Agent', content: { 'application/json': { schema: itemEnvelope } } }, 404: { $ref: '#/components/responses/NotFound' } },
        },
      },
      '/conversations': {
        get: {
          summary: 'List conversations',
          security: secured,
          parameters: [{ $ref: '#/components/parameters/Limit' }, { $ref: '#/components/parameters/Offset' }],
          responses: { 200: { description: 'Conversation list', content: { 'application/json': { schema: listEnvelope } } } },
        },
        post: {
          summary: 'Create a conversation',
          security: secured,
          parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
          responses: { 201: { description: 'Created', content: { 'application/json': { schema: itemEnvelope } } }, 200: { description: 'Idempotent replay' } },
        },
      },
      '/conversations/{id}': {
        get: { summary: 'Get a conversation', security: secured, responses: { 200: { description: 'Conversation', content: { 'application/json': { schema: itemEnvelope } } }, 404: { $ref: '#/components/responses/NotFound' } } },
        patch: { summary: 'Update a conversation', security: secured, responses: { 200: { description: 'Updated', content: { 'application/json': { schema: itemEnvelope } } }, 404: { $ref: '#/components/responses/NotFound' } } },
      },
      '/messages': {
        get: { summary: 'List messages for a conversation', security: secured, responses: { 200: { description: 'Messages', content: { 'application/json': { schema: itemEnvelope } } } } },
        post: { summary: 'Append an agent message', security: secured, parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { 201: { description: 'Created', content: { 'application/json': { schema: itemEnvelope } } } } },
      },
      '/tickets': {
        get: { summary: 'List tickets', security: secured, parameters: [{ $ref: '#/components/parameters/Limit' }, { $ref: '#/components/parameters/Offset' }], responses: { 200: { description: 'Ticket list', content: { 'application/json': { schema: listEnvelope } } } } },
        post: { summary: 'Create a ticket', security: secured, parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { 201: { description: 'Created', content: { 'application/json': { schema: itemEnvelope } } } } },
      },
      '/tickets/{id}': {
        get: { summary: 'Get a ticket', security: secured, responses: { 200: { description: 'Ticket', content: { 'application/json': { schema: itemEnvelope } } }, 404: { $ref: '#/components/responses/NotFound' } } },
        patch: { summary: 'Update a ticket', security: secured, responses: { 200: { description: 'Updated', content: { 'application/json': { schema: itemEnvelope } } }, 404: { $ref: '#/components/responses/NotFound' } } },
      },
      '/knowledge': {
        get: { summary: 'List knowledge sources (or chunks with ?source_id=)', security: secured, responses: { 200: { description: 'Sources/chunks', content: { 'application/json': { schema: listEnvelope } } } } },
      },
      '/knowledge/{id}': {
        get: { summary: 'Get a knowledge source', security: secured, responses: { 200: { description: 'Source', content: { 'application/json': { schema: itemEnvelope } } }, 404: { $ref: '#/components/responses/NotFound' } } },
      },
      '/metrics': {
        get: { summary: 'Workspace counters snapshot', security: secured, responses: { 200: { description: 'Metrics', content: { 'application/json': { schema: itemEnvelope } } } } },
      },
    },
  };
}
