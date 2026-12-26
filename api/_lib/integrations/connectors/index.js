// Connector registration point. Importing this module registers every
// shipped connector with the registry. Live verification status is tracked
// per workspace connection record — registration alone means "implemented".
import './website.js';
import './generic.js';
// Phase 05 Batch D adds: email connector, slack.js, shopify.js, wordpress.js,
// woocommerce.js, whatsapp.js (each registers itself on import).
export { listConnectors, getConnector } from '../registry.js';
