<?php
/**
 * Website widgets tab: site key for the WABEK site script and the form shortcode.
 *
 * Expects: $settings (array).
 *
 * @package Wabek\WhatsApp
 */

use Wabek\WhatsApp\Settings;

defined( 'ABSPATH' ) || exit;
?>
<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" class="wabek-form">
	<input type="hidden" name="action" value="wabek_wa_save" />
	<input type="hidden" name="tab" value="widgets" />
	<?php wp_nonce_field( 'wabek_wa_save_widgets' ); ?>

	<section class="wabek-card">
		<h2 class="wabek-card__title"><?php esc_html_e( 'WhatsApp button, chat widget and forms', 'wabek-whatsapp' ); ?></h2>
		<p class="wabek-card__intro"><?php esc_html_e( 'Shows the floating WhatsApp button, the chat widget and your WABEK forms on this website. Set them up in WABEK under CRM → Website lead capture, then paste the site key from its Install tab.', 'wabek-whatsapp' ); ?></p>
		<div class="wabek-field">
			<label for="wabek-site-key"><?php esc_html_e( 'Site key', 'wabek-whatsapp' ); ?></label>
			<input type="text" id="wabek-site-key" name="site_key" class="regular-text code" dir="ltr" autocomplete="off" pattern="[A-Za-z0-9]{16,40}" value="<?php echo esc_attr( (string) $settings['site_key'] ); ?>" />
			<p class="wabek-help"><?php esc_html_e( 'Leave empty to remove the WABEK script from your website.', 'wabek-whatsapp' ); ?></p>
		</div>
	</section>

	<section class="wabek-card">
		<h2 class="wabek-card__title"><?php esc_html_e( 'Forms', 'wabek-whatsapp' ); ?></h2>
		<p class="wabek-card__intro"><?php esc_html_e( 'Place a form in any page or post with this shortcode. The form ID is shown in WABEK next to each form.', 'wabek-whatsapp' ); ?></p>
		<p><code dir="ltr">[wabek_form id="FORM_ID"]</code></p>
		<p class="wabek-help">
			<?php
			/* translators: %s: script URL */
			printf( esc_html__( 'Script loaded from %s', 'wabek-whatsapp' ), '<code dir="ltr">' . esc_html( Settings::api_url() . '/embed/wabek.js' ) . '</code>' );
			?>
		</p>
	</section>

	<p class="wabek-submit"><button type="submit" class="button button-primary wabek-btn"><?php esc_html_e( 'Save changes', 'wabek-whatsapp' ); ?></button></p>
</form>
