<?php
/**
 * Asynchronous sending with retries.
 *
 * @package Wabek\WhatsApp
 */

namespace Wabek\WhatsApp;

defined( 'ABSPATH' ) || exit;

/**
 * Queues messages through Action Scheduler (bundled with WooCommerce; WP-Cron
 * fallback) so checkout and admin screens never wait on the API.
 *
 * Retry policy: timeouts, network errors and HTTP 5xx are retried with
 * backoff (1, 5, 15 minutes). When the platform answers 429 (more than 100
 * messages a minute) the message waits as long as it asks and goes out later,
 * so a bulk action on many orders loses nothing. Other HTTP 4xx are never retried.
 */
final class Queue {

	const SEND_HOOK = 'wabek_whatsapp_send';
	const GROUP     = 'wabek-whatsapp';

	/**
	 * Delays (seconds) before retry 1, 2, 3.
	 *
	 * @var int[]
	 */
	private static $backoff = array( 60, 300, 900 );

	/**
	 * A message is tried at most this often in all, waiting for the rate limit included.
	 */
	const MAX_ATTEMPTS = 20;

	/**
	 * Registers the worker.
	 *
	 * @return void
	 */
	public function register() {
		add_action( self::SEND_HOOK, array( __CLASS__, 'process' ), 10, 1 );
	}

	/**
	 * Logs and queues a message.
	 *
	 * @param array $row event, phone (E.164), message, order_id, template, template_params.
	 * @return int Log id (0 on failure).
	 */
	public static function enqueue( array $row ) {
		$id = Logger::insert( $row );
		if ( $id ) {
			self::schedule( $id, 0 );
		}
		return $id;
	}

	/**
	 * Schedules a send job.
	 *
	 * @param int $log_id Log id.
	 * @param int $delay  Seconds from now.
	 * @return void
	 */
	public static function schedule( $log_id, $delay ) {
		self::later( self::SEND_HOOK, array( (int) $log_id ), $delay );
	}

	/**
	 * Runs a hook in the background: Action Scheduler, or WP-Cron without it.
	 *
	 * @param string $hook  Hook.
	 * @param array  $args  Arguments.
	 * @param int    $delay Seconds from now.
	 * @return void
	 */
	public static function later( $hook, array $args, $delay = 0 ) {
		if ( $delay <= 0 && function_exists( 'as_enqueue_async_action' ) ) {
			as_enqueue_async_action( $hook, $args, self::GROUP );
		} elseif ( function_exists( 'as_schedule_single_action' ) ) {
			as_schedule_single_action( time() + max( 0, (int) $delay ), $hook, $args, self::GROUP );
		} else {
			wp_schedule_single_event( time() + max( 0, (int) $delay ), $hook, $args );
		}
	}

	/**
	 * Seconds to wait before the next try. After "too many requests": what the platform
	 * asks for, spread over a minute so that the waiting jobs do not all come back at once.
	 *
	 * @param array $result  API result.
	 * @param int   $seconds Normal delay for other errors.
	 * @return int
	 */
	public static function delay( array $result, $seconds ) {
		if ( 429 !== (int) $result['code'] ) {
			return (int) $seconds;
		}
		return max( 60, isset( $result['retry_after'] ) ? (int) $result['retry_after'] : 0 ) + wp_rand( 0, 60 );
	}

	/**
	 * Worker: sends one queued message.
	 *
	 * @param int $log_id Log id.
	 * @return void
	 */
	public static function process( $log_id ) {
		$log_id = (int) $log_id;
		if ( ! Logger::claim( $log_id ) ) {
			return; // Already sent, cancelled or picked up by another worker.
		}
		$row = Logger::get( $log_id );
		if ( ! $row ) {
			return;
		}
		$result = self::send_row( $row );
		self::record( $row, $result );
	}

	/**
	 * Sends a row immediately (used by the worker and the admin test button).
	 *
	 * @param array $row Log row.
	 * @return array API result.
	 */
	public static function send_row( array $row ) {
		$tpl = is_array( $row['template_params'] ) ? $row['template_params'] : array();
		return ( new Api_Client() )->send_message(
			Phone::digits( $row['phone'] ),
			(string) $row['message'],
			array(
				'template'          => (string) $row['template'],
				'template_params'   => isset( $tpl['params'] ) && is_array( $tpl['params'] ) ? $tpl['params'] : array(),
				'template_language' => isset( $tpl['language'] ) ? (string) $tpl['language'] : '',
				'customer_name'     => isset( $tpl['customer_name'] ) ? (string) $tpl['customer_name'] : '',
				// The same key for every retry of this queued message, so a retry after
				// a timeout never delivers it twice. "Resend" creates a new row = new key.
				'idempotency_key'   => 'wp-' . self::site_key() . '-' . (int) $row['id'],
			)
		);
	}

	/**
	 * Random per-site prefix for idempotency keys (stores sharing one WABEK
	 * account must not collide on log ids).
	 *
	 * @return string
	 */
	private static function site_key() {
		$key = (string) get_option( 'wabek_whatsapp_site_key', '' );
		if ( ! preg_match( '/^[a-z0-9]{12}$/', $key ) ) {
			$key = strtolower( wp_generate_password( 12, false, false ) );
			update_option( 'wabek_whatsapp_site_key', $key, true );
		}
		return $key;
	}

	/**
	 * Stores the outcome and schedules a retry when allowed.
	 *
	 * @param array $row    Log row, read after claim() (attempts includes this one).
	 * @param array $result API result.
	 * @return void
	 */
	public static function record( array $row, array $result ) {
		$id       = (int) $row['id'];
		$attempts = (int) $row['attempts']; // Already incremented by claim().

		if ( $result['ok'] ) {
			Logger::update(
				$id,
				array(
					'status'     => 'sent',
					'http_code'  => (int) $result['code'],
					'error'      => '',
					'message_id' => isset( $result['data']['message_id'] ) ? sanitize_text_field( (string) $result['data']['message_id'] ) : '',
				)
			);
			return;
		}

		// Waiting for the rate limit does not use up the three retries for real errors.
		$limited = 429 === (int) $result['code'];
		$tries   = isset( $row['http_code'] ) && 429 === (int) $row['http_code'] ? 1 : $attempts;
		$retry   = $result['retryable'] && $attempts < self::MAX_ATTEMPTS && ( $limited || $tries <= count( self::$backoff ) );
		Logger::update(
			$id,
			array(
				'status'    => $retry ? 'retrying' : 'failed',
				'http_code' => (int) $result['code'],
				'error'     => (string) $result['error'],
			)
		);
		if ( $retry ) {
			self::schedule( $id, self::delay( $result, $limited ? 0 : self::$backoff[ max( 0, $tries - 1 ) ] ) );
		} else {
			Logger::diagnostic( 'warning', sprintf( 'Send #%d (%s to %s) failed: HTTP %d %s', $id, $row['event'], Phone::mask( $row['phone'] ), (int) $result['code'], (string) $result['error'] ) );
		}
	}

	/**
	 * Re-queues a copy of a log row (the "Resend" action).
	 *
	 * @param int $log_id Log id.
	 * @return int New log id (0 on failure).
	 */
	public static function resend( $log_id ) {
		$row = Logger::get( $log_id );
		if ( ! $row || '' === $row['phone'] || '' === $row['message'] ) {
			return 0;
		}
		return self::enqueue(
			array(
				'event'           => $row['event'],
				'order_id'        => (int) $row['order_id'],
				'phone'           => $row['phone'],
				'message'         => $row['message'],
				'template'        => $row['template'],
				'template_params' => $row['template_params'],
			)
		);
	}
}
