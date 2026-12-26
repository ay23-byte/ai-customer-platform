// Connector registration point. Importing this module registers every
// shipped connector with the registry. Live verification status is tracked
// per workspace connection record — registration alone means "implemented".
import './website.js';
import './generic.js';
import './email.js';
import './slack.js';
import './shopify.js';
import './woocommerce.js';
import './wordpress.js';
import './whatsapp.js';
export { listConnectors, getConnector } from '../registry.js';
