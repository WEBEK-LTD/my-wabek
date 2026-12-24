<?php
/**
 * WABEK for WooCommerce: consent checkbox and cash-on-delivery confirmation,
 * without a WordPress install (small stand-ins for the functions used).
 *
 *   php integrations/wordpress/tests/consent-cod.php
 */

namespace Wabek\WhatsApp {

	final class Settings {
		public static $on = array();
		public static function is_on( $key ) {
			return ! empty( self::$on[ $key ] );
		}
		public static function get( $key ) {
			return '';
		}
		public static function has_api_key() {
			return true;
		}
		public static function consent_label() {
			return 'WhatsApp';
		}
	}
	final class Notifications {
		public static $sent = array();
		public function dispatch( $order, $event ) {
			self::$sent[] = $event;
		}
	}
	final class Api_Client {
		public static $answer;
		public static $body;
		public function create_order( array $body ) {
			self::$body = $body;
			return self::$answer;
		}
	}
	final class Queue {
		const GROUP = 'g';
		public static function later() {
			$GLOBALS['later']++;
		}
		public static function delay( array $result, $seconds ) {
			return $seconds;
		}
	}
	final class Logger {
		public static function diagnostic() {
		}
	}
	final class Phone {
		public static function to_e164( $raw ) {
			return (string) $raw;
		}
	}
}

namespace {

	error_reporting( E_ALL );
	define( 'ABSPATH', __DIR__ );
	define( 'MINUTE_IN_SECONDS', 60 );

	$meta  = array();
	$user  = 0;
	$box   = null;
	$later = 0;
	function __( $s ) {
		return $s;
	}
	function esc_html( $s ) {
		return $s;
	}
	function sanitize_text_field( $s ) {
		return $s;
	}
	function apply_filters( $name, $value ) {
		return $value;
	}
	function is_user_logged_in() {
		return $GLOBALS['user'] > 0;
	}
	function get_current_user_id() {
		return $GLOBALS['user'];
	}
	function get_user_meta( $id, $key ) {
		return isset( $GLOBALS['meta'][ $key ] ) ? $GLOBALS['meta'][ $key ] : '';
	}
	function update_user_meta( $id, $key, $value ) {
		$GLOBALS['meta'][ $key ] = $value;
	}
	function delete_user_meta( $id, $key ) {
		unset( $GLOBALS['meta'][ $key ] );
	}
	function woocommerce_form_field( $key, $args, $value ) {
		$GLOBALS['box'] = $value;
	}
	function woocommerce_register_additional_checkout_field() {
	}
	function as_enqueue_async_action() {
	}
	function as_schedule_single_action() {
		$GLOBALS['later']++;
	}
	function wc_get_order( $order ) {
		return is_object( $order ) ? $order : $GLOBALS['order'];
	}

	class WC_Order {
		public $meta  = array();
		public $notes = array();
		public function get_meta( $key ) {
			return isset( $this->meta[ $key ] ) ? $this->meta[ $key ] : '';
		}
		public function update_meta_data( $key, $value ) {
			$this->meta[ $key ] = $value;
		}
		public function add_order_note( $note ) {
			$this->notes[] = $note;
		}
		public function get_customer_id() {
			return $GLOBALS['user'];
		}
		public function get_billing_phone() {
			return '+966501234567';
		}
		public function get_items() {
			return array();
		}
		public function has_status() {
			return false;
		}
		public function __call( $name, $args ) {
			return '';
		}
	}

	require __DIR__ . '/../wabek-whatsapp/includes/class-consent.php';
	require __DIR__ . '/../wabek-whatsapp/includes/class-cod.php';

	use Wabek\WhatsApp\Api_Client;
	use Wabek\WhatsApp\Cod;
	use Wabek\WhatsApp\Consent;
	use Wabek\WhatsApp\Notifications;
	use Wabek\WhatsApp\Settings;

	$passes = 0;
	$fails  = 0;
	function check( $ok, $what ) {
		$ok ? $GLOBALS['passes']++ : $GLOBALS['fails']++;
		if ( ! $ok ) {
			fwrite( STDERR, "FAIL: $what\n" );
		}
	}

	// The checkbox: how it starts, by setting and by the customer's earlier answer.
	$consent = new Consent();
	foreach ( array( array( true, '', 0 ), array( true, 'yes', 1 ), array( true, 'no', 0 ), array( false, '', 1 ), array( false, 'yes', 1 ), array( false, 'no', 0 ) ) as $case ) {
		Settings::$on = array( 'consent_enabled' => true, 'consent_required' => $case[0] );
		$user         = 7;
		$meta         = '' === $case[1] ? array() : array( Consent::FIELD => $case[1] );
		$consent->render_checkout_field();
		check( $box === $case[2], 'box ' . json_encode( $case ) );
	}
	$meta = array( Consent::USER_OPTOUT => 'yes', Consent::FIELD => 'yes' );
	$consent->render_checkout_field();
	check( 0 === $box, 'the box of a customer who opted out is empty' );
	$user = 0;
	$consent->render_checkout_field();
	check( 1 === $box, 'the box of a guest starts ticked' );

	// Block checkout: [required, raw answer, stored, may be messaged].
	foreach ( array( array( false, '', '', true ), array( false, '0', '', true ), array( false, '1', 'yes', true ), array( true, '0', 'no', false ), array( true, '1', 'yes', true ) ) as $case ) {
		Settings::$on = array( 'consent_enabled' => true, 'consent_required' => $case[0] );
		$order        = new WC_Order();
		$order->meta['_wc_other/' . Consent::BLOCK_FIELD] = $case[1];
		$consent->save_block( $order );
		check( $order->get_meta( Consent::ORDER_META ) === $case[2] && Consent::allows( $order ) === $case[3], 'block checkout ' . json_encode( $case ) );
	}

	// Classic checkout, not required: an unticked box still means no.
	Settings::$on = array( 'consent_enabled' => true );
	$order        = new WC_Order();
	$consent->save_classic( $order );
	check( ! Consent::allows( $order ), 'unticked on the classic checkout' );

	// COD: what the customer gets and what the note says, by WABEK's answer.
	$run = function ( array $answer, $consented = true, array $order_meta = array() ) use ( &$order, &$later ) {
		$order                 = new WC_Order();
		$order->meta           = $order_meta + array( Consent::ORDER_META => $consented ? 'yes' : 'no' );
		Notifications::$sent   = array();
		$later                 = 0;
		Api_Client::$answer    = $answer;
		Cod::process( 1 );
		return array( Notifications::$sent, $order->notes ? $order->notes[0] : '', $later );
	};
	$ok = function ( $status, $reason = null ) {
		return array( 'ok' => true, 'data' => array( 'order' => array( 'status' => $status, 'status_reason' => $reason ) ) );
	};
	foreach ( array( 'awaiting_reply' => 'requested (awaiting_reply)', 'pending' => 'requested', 'flagged' => 'your review', 'confirmed' => 'requested' ) as $status => $note ) {
		$r = $run( $ok( $status ) );
		check( array() === $r[0] && false !== strpos( $r[1], $note ), "$status: no second message, true note" );
	}
	$r = $run( $ok( 'not_required' ) );
	check( array( 'new_order' ) === $r[0] && false !== strpos( $r[1], 'Turn on' ), 'bot off: normal message' );
	$r = $run( $ok( 'failed', 'quota' ) );
	check( array( 'new_order' ) === $r[0] && false !== strpos( $r[1], '(quota)' ), 'limit reached: normal message' );
	$r = $run( $ok( 'not_required' ), false );
	check( array() === $r[0] && false === Api_Client::$body['send_confirmation'] && false !== strpos( $r[1], 'did not agree' ), 'no consent: listed, not messaged' );
	$down = array( 'ok' => false, 'code' => 0, 'retryable' => true, 'error' => 'timeout', 'data' => array() );
	check( array( array(), '', 1 ) === $run( $down ), 'connection error: tried again first' );
	$r = $run( $down, true, array( '_wabek_wa_cod_retry' => 1 ) );
	check( array( 'new_order' ) === $r[0] && false !== strpos( $r[1], 'timeout' ), 'second error: normal message' );
	$r = $run( $down, true, array( '_wabek_wa_cod_retry' => 1766000000 ) );
	check( array( 'new_order' ) === $r[0], 'second error of an order first tried by version 1.3.0' );
	$busy = array( 'code' => 429 ) + $down;
	check( array( array(), '', 1 ) === $run( $busy, true, array( '_wabek_wa_cod_retry' => 4 ) ), 'too many requests: waits longer' );
	check( 0 === $run( $busy, true, array( '_wabek_wa_cod_retry' => 5 ) )[2], 'too many requests: not forever' );
	$r = $run( array( 'ok' => false, 'code' => 401, 'retryable' => false, 'error' => 'Invalid API key', 'data' => array() ) );
	check( array( 'new_order' ) === $r[0], 'final error: normal message' );

	echo "consent-cod: $passes passed, $fails failed\n";
	exit( $fails ? 1 : 0 );
}
