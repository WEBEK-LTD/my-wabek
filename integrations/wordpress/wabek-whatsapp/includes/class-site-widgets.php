<?php
/**
 * Website widgets: loads the WABEK site script (floating WhatsApp button,
 * chat widget, lead forms) on every front-end page and provides the
 * [wabek_form id="…"] shortcode. Works with or without WooCommerce.
 *
 * @package Wabek\WhatsApp
 */

namespace Wabek\WhatsApp;

defined( 'ABSPATH' ) || exit;

/**
 * Site script + form shortcode.
 */
class Site_Widgets {

	const HANDLE = 'wabek-site';

	/**
	 * Hooks.
	 *
	 * @return void
	 */
	public function register() {
		add_action( 'wp_enqueue_scripts', array( $this, 'enqueue' ) );
		add_filter( 'script_loader_tag', array( $this, 'script_tag' ), 10, 2 );
		add_shortcode( 'wabek_form', array( $this, 'shortcode' ) );
	}

	/**
	 * A valid site key, or ''.
	 *
	 * @return string
	 */
	public static function site_key() {
		$key = (string) Settings::get( 'site_key' );
		return preg_match( '/^[A-Za-z0-9]{16,40}$/', $key ) ? $key : '';
	}

	/**
	 * Script URL on the WABEK server.
	 *
	 * @return string
	 */
	public static function script_url() {
		return Settings::api_url() . '/embed/wabek.js';
	}

	/**
	 * Enqueues the site script when a site key is saved.
	 *
	 * @return void
	 */
	public function enqueue() {
		if ( '' === self::site_key() ) {
			return;
		}
		// No version query string: the script is served (and cached) by WABEK.
		wp_enqueue_script( self::HANDLE, self::script_url(), array(), null, array( 'in_footer' => true, 'strategy' => 'async' ) ); // phpcs:ignore WordPress.WP.EnqueuedResourceParameters.MissingVersion
	}

	/**
	 * Adds data-key (and async on WordPress before 6.3) to the script tag.
	 *
	 * @param string $tag    Script tag.
	 * @param string $handle Handle.
	 * @return string
	 */
	public function script_tag( $tag, $handle ) {
		if ( self::HANDLE !== $handle ) {
			return $tag;
		}
		$extra = ' data-key="' . esc_attr( self::site_key() ) . '"';
		if ( false === strpos( $tag, ' async' ) ) {
			$extra .= ' async';
		}
		return preg_replace( '/<script\s/', '<script' . $extra . ' ', $tag, 1 );
	}

	/**
	 * [wabek_form id="FORM_ID"] — where a WABEK lead form appears.
	 *
	 * @param array|string $atts Shortcode attributes.
	 * @return string
	 */
	public function shortcode( $atts ) {
		$atts = shortcode_atts( array( 'id' => '' ), is_array( $atts ) ? $atts : array(), 'wabek_form' );
		$id   = (string) $atts['id'];
		if ( ! preg_match( '/^[A-Za-z0-9]{10,40}$/', $id ) ) {
			return current_user_can( 'manage_options' )
				? '<p>' . esc_html__( 'WABEK form: the form ID is missing or invalid.', 'wabek-whatsapp' ) . '</p>'
				: '';
		}
		if ( '' === self::site_key() && current_user_can( 'manage_options' ) ) {
			return '<div data-wabek-form="' . esc_attr( $id ) . '"></div><p>' . esc_html__( 'WABEK form: save your site key in WABEK → Website widgets so the form can load.', 'wabek-whatsapp' ) . '</p>';
		}
		return '<div data-wabek-form="' . esc_attr( $id ) . '"></div>';
	}
}
