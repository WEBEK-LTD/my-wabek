<?php
/**
 * WABEK for WooCommerce: waiting for the rate limit, one cart reminder, and carts that
 * are cancelled, without a WordPress install (SQLite stands in for the database).
 *
 *   php integrations/wordpress/tests/queue-carts.php
 */

namespace Wabek\WhatsApp {

	final class Settings {
		public static $on = array( 'cart_enabled' => true );
		public static function is_on( $key ) {
			return ! empty( self::$on[ $key ] );
		}
		public static function get( $key ) {
			return 'cart_delay' === $key ? 60 : '';
		}
		public static function has_api_key() {
			return true;
		}
		public static function api_key() {
			return 'k';
		}
		public static function api_url() {
			return 'https://waabek.test';
		}
		public static function default_cart_message() {
			return 'Hi';
		}
	}
	final class Logger {
		public static $rows = array();
		public static function insert( array $row ) {
			self::$rows[] = $row + array( 'id' => count( self::$rows ) + 1, 'status' => 'queued', 'attempts' => 0, 'http_code' => 0, 'order_id' => 0, 'template' => '', 'template_params' => array() );
			return count( self::$rows );
		}
		public static function claim( $id ) {
			if ( ! in_array( self::$rows[ $id - 1 ]['status'], array( 'queued', 'retrying' ), true ) ) {
				return false;
			}
			self::$rows[ $id - 1 ]['status'] = 'sending';
			self::$rows[ $id - 1 ]['attempts']++;
			return true;
		}
		public static function get( $id ) {
			return self::$rows[ $id - 1 ];
		}
		public static function update( $id, array $fields ) {
			self::$rows[ $id - 1 ] = $fields + self::$rows[ $id - 1 ];
		}
		public static function diagnostic( $level, $text ) {
			if ( 'error' === $level ) {
				fwrite( STDERR, "$text\n" );
			}
		}
	}
	final class Phone {
		public static function to_e164( $raw ) {
			return (string) $raw;
		}
		public static function digits( $v ) {
			return ltrim( $v, '+' );
		}
		public static function mask( $v ) {
			return '…';
		}
	}
	final class Consent {
		const FIELD       = 'f';
		const USER_OPTOUT = 'o';
	}
	final class Message_Builder {
		public static function site_name() {
			return 'Shop';
		}
		public static function plain( $v ) {
			return $v;
		}
		public static function render( $t ) {
			return $t;
		}
		public static function template_params() {
			return array();
		}
	}
}

namespace {

	error_reporting( E_ALL );
	foreach ( array( 'ABSPATH' => __DIR__, 'MINUTE_IN_SECONDS' => 60, 'HOUR_IN_SECONDS' => 3600, 'DAY_IN_SECONDS' => 86400, 'ARRAY_A' => 'A', 'ENT' => 1, 'WABEK_WA_VERSION' => 'test' ) as $k => $v ) {
		define( $k, $v );
	}

	$now     = 1800000000;
	$answers = array(); // What the platform answers, in order; 200 when empty.
	$calls   = array(); // [path, body].
	$jobs    = array(); // [hook, args, delay].
	function __( $s ) {
		return $s;
	}
	function apply_filters( $name, $value ) {
		return $value;
	}
	function sanitize_text_field( $s ) {
		return $s;
	}
	function get_current_user_id() {
		return 0;
	}
	function get_user_meta() {
		return '';
	}
	function get_option( $k, $d = '' ) {
		return $d;
	}
	function update_option() {
	}
	function wp_generate_password( $n ) {
		return str_repeat( 'a', $n );
	}
	function current_time() {
		return gmdate( 'Y-m-d H:i:s', time() + $GLOBALS['shift'] );
	}
	$shift = 0;
	function wp_json_encode( $v ) {
		return json_encode( $v );
	}
	function wp_specialchars_decode( $s ) {
		return $s;
	}
	function add_query_arg( $a, $u ) {
		return $u . '?' . http_build_query( $a );
	}
	function wc_get_cart_url() {
		return 'https://shop.test/cart';
	}
	function home_url() {
		return 'https://shop.test';
	}
	function wp_parse_url( $u, $c ) {
		return parse_url( $u, $c );
	}
	function get_locale() {
		return 'ar';
	}
	function get_woocommerce_currency() {
		return 'SAR';
	}
	function wp_rand( $a, $b ) {
		return $b;
	}
	function is_wp_error() {
		return false;
	}
	function wp_remote_request( $url, $args ) {
		$GLOBALS['calls'][] = array( parse_url( $url, PHP_URL_PATH ), json_decode( $args['body'], true ) );
		$a = array_shift( $GLOBALS['answers'] );
		return $a ? $a : array( 200, '' );
	}
	function wp_remote_retrieve_response_code( $r ) {
		return $r[0];
	}
	function wp_remote_retrieve_body( $r ) {
		return '{}';
	}
	function wp_remote_retrieve_header( $r, $h ) {
		return 'retry-after' === $h ? $r[1] : '';
	}
	function as_enqueue_async_action( $hook, $args ) {
		$GLOBALS['jobs'][] = array( $hook, $args, 0 );
	}
	function as_schedule_single_action( $time, $hook, $args ) {
		$GLOBALS['jobs'][] = array( $hook, $args, $time - time() );
	}
	function as_unschedule_all_actions( $hook, $args ) {
		$GLOBALS['jobs'] = array_values( array_filter( $GLOBALS['jobs'], function ( $j ) use ( $hook, $args ) {
			return $j[0] !== $hook || $j[1] !== $args;
		} ) );
	}
	class Shop {
		public $session;
		public $cart;
		public $id = 's1';
		public function __construct() {
			$this->session = $this;
			$this->cart    = $this;
		}
		public function get_customer_id() {
			return $this->id;
		}
		public function is_empty() {
			return false;
		}
		public function get_cart() {
			return array( array( 'product_id' => 1, 'quantity' => 2 ) );
		}
		public function get_total( $c = '' ) {
			return '99.5';
		}
	}
	$shop = new Shop();
	function WC() {
		return $GLOBALS['shop'];
	}
	class Wpdb_Sqlite {
		public $prefix    = 'wp_';
		public $insert_id = 0;
		public $pdo;
		public function __construct() {
			$this->pdo = new PDO( 'sqlite::memory:' );
			$this->pdo->setAttribute( PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION );
			$this->pdo->exec( 'CREATE TABLE wp_wabek_wa_carts (id INTEGER PRIMARY KEY, created_at, updated_at, user_id, session_key, phone, first_name, cart, cart_total, token, status)' );
		}
		public function prepare( $sql, ...$args ) {
			$i = 0;
			return preg_replace_callback( '/%[sd]/', function ( $m ) use ( &$i, $args ) {
				$v = $args[ $i++ ];
				return '%d' === $m[0] ? (int) $v : $this->pdo->quote( (string) $v );
			}, $sql );
		}
		public function get_row( $sql ) {
			$r = $this->pdo->query( $sql )->fetch( PDO::FETCH_ASSOC );
			return $r ? $r : null;
		}
		public function get_var( $sql ) {
			$r = $this->pdo->query( $sql )->fetchColumn();
			return false === $r ? null : $r;
		}
		public function query( $sql ) {
			return $this->pdo->exec( $sql );
		}
		public function insert( $t, $d ) {
			$this->pdo->prepare( "INSERT INTO $t (" . implode( ',', array_keys( $d ) ) . ') VALUES (' . implode( ',', array_fill( 0, count( $d ), '?' ) ) . ')' )->execute( array_values( $d ) );
			$this->insert_id = (int) $this->pdo->lastInsertId();
		}
		public function update( $t, $d, $w ) {
			$this->pdo->prepare( "UPDATE $t SET " . implode( ' = ?, ', array_keys( $d ) ) . ' = ? WHERE id = ?' )->execute( array_merge( array_values( $d ), array( $w['id'] ) ) );
		}
	}
	$wpdb = new Wpdb_Sqlite();

	foreach ( array( 'api-client', 'queue', 'abandoned-cart', 'crm-sync' ) as $c ) {
		require __DIR__ . "/../wabek-whatsapp/includes/class-$c.php";
	}

	use Wabek\WhatsApp\Abandoned_Cart;
	use Wabek\WhatsApp\Crm_Sync;
	use Wabek\WhatsApp\Logger;
	use Wabek\WhatsApp\Queue;
	use Wabek\WhatsApp\Settings;

	$passes = 0;
	$fails  = 0;
	function check( $ok, $what ) {
		$ok ? $GLOBALS['passes']++ : $GLOBALS['fails']++;
		if ( ! $ok ) {
			fwrite( STDERR, "FAIL: $what\n" );
		}
	}
	$message = function ( array $codes ) use ( &$answers, &$jobs ) {
		$answers = $codes;
		$jobs    = array();
		$id      = Queue::enqueue( array( 'event' => 'x', 'phone' => '+966500000001', 'message' => 'Hi' ) );
		$delays  = array();
		while ( $jobs ) {
			$job      = array_shift( $jobs );
			$delays[] = $job[2];
			Queue::process( $job[1][0] );
		}
		return array( Logger::get( $id )['status'], $delays );
	};

	// Messages.
	check( array( 'sent', array( 0 ) ) === $message( array() ), 'sent at once' );
	$r = $message( array( array( 429, '' ), array( 429, '120' ), array( 429, '9' ), array( 429, '9' ), array( 429, '9' ) ) );
	check( 'sent' === $r[0] && array( 0, 120, 180, 120, 120, 120 ) === $r[1], 'five times "too many requests", then sent ' . json_encode( $r ) );
	$r = $message( array_fill( 0, 30, array( 429, '60' ) ) );
	check( 'failed' === $r[0] && 20 === count( $r[1] ), 'not forever' );
	$r = $message( array_fill( 0, 9, array( 500, '' ) ) );
	check( 'failed' === $r[0] && array( 0, 60, 300, 900 ) === $r[1], 'server errors: three retries as before' );
	$r = $message( array( array( 429, '' ), array( 429, '' ), array( 429, '' ), array( 429, '' ), array( 500, '' ) ) );
	check( 'sent' === $r[0], 'an error after waiting is retried too' );
	check( 'failed' === $message( array( array( 400, '' ) ) )[0], 'a refused message is not retried' );

	// One reminder.
	$status = function () use ( $wpdb ) {
		return $wpdb->pdo->query( 'SELECT status FROM wp_wabek_wa_carts ORDER BY id' )->fetchAll( PDO::FETCH_COLUMN );
	};
	$jobs = array();
	Abandoned_Cart::capture( '+966500000002', 'SA', 'Sara', true );
	Abandoned_Cart::capture( '+966500000002', 'SA', 'Sara', true );
	check( 1 === count( $jobs ) && array( 'pending' ) === $status(), 'one cart, one job' );
	Abandoned_Cart::send_reminder( 1 );
	check( array( 'reminded' ) === $status(), 'reminded' );
	Abandoned_Cart::capture( '+966500000002', 'SA', 'Sara', true );
	$shop->id = 's2';
	Abandoned_Cart::capture( '+966500000002', 'SA', 'Sara', true );
	check( array( 'reminded' ) === $status(), 'back through the link, also in another browser: no second one' );
	$wpdb->query( "UPDATE wp_wabek_wa_carts SET status = 'recovered'" );
	Abandoned_Cart::capture( '+966500000002', 'SA', 'Sara', true );
	check( array( 'recovered', 'pending' ) === $status(), 'after an order the next cart counts again' );
	$wpdb->query( "UPDATE wp_wabek_wa_carts SET status = 'reminded', updated_at = '2020-01-01 00:00:00' WHERE id = 1" );
	Abandoned_Cart::send_reminder( 2 );
	check( array( 'reminded', 'reminded' ) === $status(), 'after more than 7 days it is sent' );

	// Carts for WABEK.
	$wpdb->query( 'DELETE FROM wp_wabek_wa_carts' );
	Settings::$on = array( 'cart_enabled' => true, 'cart_wabek' => true, 'consent_enabled' => true, 'consent_required' => true );
	$calls        = array();
	$jobs         = array();
	$answers      = array( array( 429, '60' ) );
	Abandoned_Cart::capture( '+966500000003', 'SA', 'Omar', true );
	check( 1 === count( $jobs ) && Crm_Sync::CART_HOOK === $jobs[0][0] && 120 === $jobs[0][2], 'a refused cart is sent again later' );
	$job  = $jobs[0];
	$jobs = array();
	$shop = null; // In the background there is no open cart.
	call_user_func_array( array( Crm_Sync::class, 'push_cart' ), $job[1] );
	check( 2 === count( $calls ) && $calls[0] === $calls[1] && 99.5 === $calls[1][1]['total'], 'the same cart with its total' );
	$shop     = new Shop();
	$shop->id = 's2';
	$shift    = 5;
	Abandoned_Cart::capture( '+966500000003', 'SA', 'Omar', false );
	check( array( '/api/v1/growth/carts', array( 'cart_id' => 'wc-1', 'source' => 'woocommerce', 'status' => 'cancelled' ) ) === end( $calls ), 'consent taken back: WABEK is told' );
	call_user_func_array( array( Crm_Sync::class, 'push_cart' ), $job[1] );
	check( 3 === count( $calls ), 'an old retry does not bring the cart back' );

	echo "queue-carts: $passes passed, $fails failed\n";
	exit( $fails ? 1 : 0 );
}
