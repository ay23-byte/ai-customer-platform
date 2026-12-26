<?php
/**
 * Plugin Name:       ResolveAI Chat Widget
 * Plugin URI:        https://resolveai.example/
 * Description:       Embeds the ResolveAI support chat widget on your WordPress site using your workspace public key.
 * Version:           1.0.0
 * Author:            ResolveAI
 * License:           MIT
 * Text Domain:       resolveai-widget
 *
 * Sends no WordPress credentials anywhere: the embed script is loaded with
 * the scoped public key only (data-resolveai-key). Chat traffic goes to the
 * ResolveAI API base you configure below.
 */

if (!defined('ABSPATH')) {
    exit;
}

define('RESOLVEAI_WIDGET_OPTION_KEY', 'resolveai_widget_public_key');
define('RESOLVEAI_WIDGET_OPTION_API', 'resolveai_widget_api_base');

/** Admin settings page (slug: resolveai-widget). */
function resolveai_widget_register_settings() {
    register_setting('resolveai_widget_group', RESOLVEAI_WIDGET_OPTION_KEY, array(
        'type' => 'string',
        'sanitize_callback' => 'sanitize_text_field',
    ));
    register_setting('resolveai_widget_group', RESOLVEAI_WIDGET_OPTION_API, array(
        'type' => 'string',
        'sanitize_callback' => 'esc_url_raw',
    ));
    add_options_page(
        __('ResolveAI Chat', 'resolveai-widget'),
        __('ResolveAI Chat', 'resolveai-widget'),
        'manage_options',
        'resolveai-widget',
        'resolveai_widget_settings_page'
    );
}
add_action('admin_init', 'resolveai_widget_register_settings');

function resolveai_widget_settings_page() {
    if (!current_user_can('manage_options')) {
        wp_die(esc_html__('You do not have permission to view this page.', 'resolveai-widget'));
    }
    $public_key = get_option(RESOLVEAI_WIDGET_OPTION_KEY, '');
    $api_base   = get_option(RESOLVEAI_WIDGET_OPTION_API, '');
    ?>
    <div class="wrap">
        <h1><?php echo esc_html__('ResolveAI Chat Widget', 'resolveai-widget'); ?></h1>
        <form method="post" action="options.php">
            <?php settings_fields('resolveai_widget_group'); ?>
            <table class="form-table">
                <tr>
                    <th scope="row"><label for="resolveai_widget_public_key"><?php echo esc_html__('Public key', 'resolveai-widget'); ?></label></th>
                    <td>
                        <input type="text" id="resolveai_widget_public_key" name="<?php echo esc_attr(RESOLVEAI_WIDGET_OPTION_KEY); ?>"
                               value="<?php echo esc_attr($public_key); ?>" class="regular-text" placeholder="rw_pub_...">
                        <p class="description"><?php echo esc_html__('From ResolveAI dashboard → Integrations → Website widget. Safe to publish: it only identifies the widget.', 'resolveai-widget'); ?></p>
                    </td>
                </tr>
                <tr>
                    <th scope="row"><label for="resolveai_widget_api_base"><?php echo esc_html__('API base URL', 'resolveai-widget'); ?></label></th>
                    <td>
                        <input type="url" id="resolveai_widget_api_base" name="<?php echo esc_attr(RESOLVEAI_WIDGET_OPTION_API); ?>"
                               value="<?php echo esc_url($api_base); ?>" class="regular-text" placeholder="https://your-resolveai-host">
                        <p class="description"><?php echo esc_html__('Origin serving widget.js and /api. Leave empty to use the script origin.', 'resolveai-widget'); ?></p>
                    </td>
                </tr>
            </table>
            <?php submit_button(); ?>
        </form>
    </div>
    <?php
}

/** Print the embed script in the footer when a key is configured. */
function resolveai_widget_enqueue() {
    $public_key = trim((string) get_option(RESOLVEAI_WIDGET_OPTION_KEY, ''));
    if ($public_key === '') {
        return; // Not configured: emit nothing.
    }
    $api_base = rtrim(trim((string) get_option(RESOLVEAI_WIDGET_OPTION_API, '')), '/');
    $src = ($api_base !== '' ? $api_base : home_url('/')) . '/widget.js';
    ?>
    <script src="<?php echo esc_url($src); ?>" data-resolveai-key="<?php echo esc_attr($public_key); ?>"<?php echo $api_base !== '' ? ' data-resolveai-api="' . esc_attr($api_base) . '"' : ''; ?> async></script>
    <?php
}
add_action('wp_footer', 'resolveai_widget_enqueue');

/** [resolveai_chat] shortcode: same embed, placed inline. */
function resolveai_widget_shortcode($atts = array()) {
    $atts = shortcode_atts(array('key' => ''), $atts, 'resolveai_chat');
    $public_key = trim($atts['key'] !== '' ? $atts['key'] : (string) get_option(RESOLVEAI_WIDGET_OPTION_KEY, ''));
    if ($public_key === '') {
        return '';
    }
    $api_base = rtrim(trim((string) get_option(RESOLVEAI_WIDGET_OPTION_API, '')), '/');
    $src = ($api_base !== '' ? $api_base : home_url('/')) . '/widget.js';
    return '<script src="' . esc_url($src) . '" data-resolveai-key="' . esc_attr($public_key) . '"'
        . ($api_base !== '' ? ' data-resolveai-api="' . esc_attr($api_base) . '"' : '') . ' async></script>';
}
add_shortcode('resolveai_chat', 'resolveai_widget_shortcode');
