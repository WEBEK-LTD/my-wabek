<?php
/**
 * Cash-on-delivery confirmation: forwards COD orders to WABEK
 * (POST /api/v1/orders). WABEK sends the customer a WhatsApp message with
 * Confirm / Cancel and, with REST API keys saved in WABEK, writes the result
 * back to the order (status + private note). An order cancelled, paid or
 * completed in the store is reported to WABEK, which then stops asking the customer.
 *
 * @package Wabek\WhatsApp
 */

namespace Wabek\WhatsApp;

defined( 'ABSPATH' ) || exit;

/**
 * Sends COD orders to WABEK in the background (never during checkout).
 */
final class Cod {

	const HOOK        = 'wabek_whatsapp_cod_order';
	const UPDATE_HOOK = 'wabek_whatsapp_cod_update';

	/**
	 * Registers the background workers and the order changes WABEK has to know about.
	 *
	 * @return void
	 */
	public function register() {
		add_action( self::HOOK, array( __CLASS__, 'process' ), 10, 1 );
		add_action( self::UPDATE_HOOK, array( __CLASS__, 'process_update' ), 10, 3 );
		add_action( 'woocommerce_order_status_cancelled', array( __CLASS__, 'on_cancelled' ), 30, 1 );
		add_action( 'woocommerce_order_status_refunded', array( __CLASS__, 'on_refunded' ), 30, 1 );
		add_action( 'woocommerce_order_status_completed', array( __CLASS__, 'on_completed' ), 30, 1 );
		add_action( 'woocommerce_payment_complete', array( __CLASS__, 'on_paid' ), 30, 1 );
	}

	/**
	 * Whether this order goes to the WABEK confirmation bot.
	 *
	 * @param \WC_Order $order Order.
	 * @return bool
	 */
	public static function applies( $order ) {
		return Settings::is_on( 'cod_confirm' ) && Settings::has_api_key() && $order && 'cod' === $order->get_payment_method();
	}

	/**
	 * Schedules the forward of one order.
	 *
	 * @param int $order_id Order id.
	 * @return void
	 */
	public static function schedule( $order_id ) {
		$args = array( (int) $order_id );
		if ( function_exists( 'as_enqueue_async_action' ) ) {
			as_enqueue_async_action( self::HOOK, $args, Queue::GROUP );
		} else {
			wp_schedule_single_event( time(), self::HOOK, $args );
		}
	}

	/**
	 * Order cancelled in the store.
	 *
	 * @param int $order_id Order id.
	 * @return void
	 */
	public static function on_cancelled( $order_id ) {
		self::schedule_update( $order_id, 'cancel' );
	}

	/**
	 * Order refunded. After it was completed this is a return, not a cancellation.
	 *
	 * @param int $order_id Order id.
	 * @return void
	 */
	public static function on_refunded( $order_id ) {
		$order = wc_get_order( $order_id );
		if ( $order && ! $order->get_date_completed() ) {
			self::on_cancelled( $order_id );
		}
	}

	/**
	 * Order completed: delivered and paid.
	 *
	 * @param int $order_id Order id.
	 * @return void
	 */
	public static function on_completed( $order_id ) {
		self::schedule_update( $order_id, 'complete' );
	}

	/**
	 * Order paid, not delivered yet.
	 *
	 * @param int $order_id Order id.
	 * @return void
	 */
	public static function on_paid( $order_id ) {
		self::schedule_update( $order_id, 'mark_paid' );
	}

	/**
	 * Reports a change of an order that was sent to WABEK (or may have been: the answer got lost).
	 *
	 * @param int    $order_id Order id.
	 * @param string $action   cancel|mark_paid|complete.
	 * @param int    $attempt  0 = now; 1–5 = after 5 minutes, 15 minutes … 7 hours.
	 * @return void
	 */
	private static function schedule_update( $order_id, $action, $attempt = 0 ) {
		$order = wc_get_order( $order_id );
		if ( ! $order || ! Settings::has_api_key() || ! ( $order->get_meta( '_wabek_wa_cod_sent' ) || $order->get_meta( '_wabek_wa_cod_retry' ) ) ) {
			return;
		}
		$time = time() + ( $attempt ? 5 * MINUTE_IN_SECONDS * pow( 3, $attempt - 1 ) : 0 );
		$args = array( (int) $order_id, $action, $attempt );
		if ( function_exists( 'as_schedule_single_action' ) ) {
			as_schedule_single_action( $time, self::UPDATE_HOOK, $args, Queue::GROUP );
		} else {
			wp_schedule_single_event( $time, self::UPDATE_HOOK, $args );
		}
	}

	/**
	 * Worker: tells WABEK that the order was cancelled, paid or completed.
	 *
	 * @param int    $order_id Order id.
	 * @param string $action   cancel|mark_paid|complete.
	 * @param int    $attempt  Earlier attempts.
	 * @return void
	 */
	public static function process_update( $order_id, $action, $attempt = 0 ) {
		$result = ( new Api_Client() )->update_order( (string) $order_id, $action );
		if ( $result['ok'] || 404 === $result['code'] ) {
			return;
		}
		Logger::diagnostic( 'error', 'COD order ' . (int) $order_id . ' (' . $action . ') not reported to WABEK: ' . $result['error'] );
		if ( $result['retryable'] && $attempt < 5 ) {
			self::schedule_update( $order_id, $action, $attempt + 1 );
		}
	}

	/**
	 * Sends the order to WABEK. Tried again once after 5 minutes on a network error,
	 * and up to five times while WABEK answers "too many requests".
	 * When WABEK does not ask the customer, they get the normal "new order" message.
	 *
	 * @param int $order_id Order id.
	 * @return void
	 */
	public static function process( $order_id ) {
		$order = wc_get_order( $order_id );
		if ( ! $order || $order->get_meta( '_wabek_wa_cod_sent' ) || $order->has_status( array( 'cancelled', 'refunded', 'failed', 'completed' ) ) ) {
			return;
		}
		$phone = Consent::order_phone( $order );
		if ( '' === $phone ) {
			Logger::diagnostic( 'warning', 'COD order ' . $order->get_id() . ': missing or invalid phone number.' );
			return;
		}
		$items = array();
		foreach ( $order->get_items() as $item ) {
			$items[] = array(
				'name'     => $item->get_name(),
				'quantity' => (int) $item->get_quantity(),
				'price'    => (float) $order->get_item_total( $item, true ),
			);
		}
		$address = trim( implode( ', ', array_filter( array( $order->get_shipping_address_1(), $order->get_shipping_city(), $order->get_shipping_state(), $order->get_shipping_country() ) ) ) );
		if ( '' === $address ) {
			$address = trim( implode( ', ', array_filter( array( $order->get_billing_address_1(), $order->get_billing_city(), $order->get_billing_country() ) ) ) );
		}
		$body = array(
			'source'           => 'woocommerce',
			'external_id'      => (string) $order->get_id(),
			'order_number'     => (string) $order->get_order_number(),
			'customer_name'    => trim( $order->get_billing_first_name() . ' ' . $order->get_billing_last_name() ),
			'phone'            => preg_replace( '/\D/', '', $phone ),
			'total'            => (float) $order->get_total(),
			'currency'         => $order->get_currency(),
			'items'            => array_slice( $items, 0, 50 ),
			'shipping_address' => $address,
			'payment_method'   => 'cod',
		);
		// Without consent the order is listed in WABEK, but the customer is not messaged.
		$allowed = Consent::allows( $order );
		if ( ! $allowed ) {
			$body['send_confirmation'] = false;
		}
		$instance = (string) Settings::get( 'instance_id' );
		if ( '' !== $instance ) {
			$body['instance_id'] = $instance;
		}
		$result = ( new Api_Client() )->create_order( $body );
		if ( $result['ok'] ) {
			$order->update_meta_data( '_wabek_wa_cod_sent', time() );
			$order->save_meta_data();
			$status = isset( $result['data']['order']['status'] ) ? sanitize_text_field( $result['data']['order']['status'] ) : 'pending';
			$reason = isset( $result['data']['order']['status_reason'] ) ? sanitize_text_field( $result['data']['order']['status_reason'] ) : '';
			if ( ! $allowed ) {
				$order->add_order_note( __( 'WABEK: no WhatsApp confirmation, the customer did not agree to WhatsApp messages or opted out.', 'wabek-whatsapp' ) );
			} elseif ( 'not_required' === $status ) {
				$order->add_order_note( __( 'WABEK: no WhatsApp confirmation was requested. Turn on the cash-on-delivery confirmation in your WABEK dashboard to use it.', 'wabek-whatsapp' ) );
				self::fall_back( $order );
			} elseif ( 'failed' === $status ) {
				/* translators: %s: reason code from WABEK, e.g. quota */
				$order->add_order_note( sprintf( __( 'WABEK: the WhatsApp confirmation could not be sent (%s).', 'wabek-whatsapp' ), '' !== $reason ? $reason : $status ) );
				self::fall_back( $order );
			} elseif ( 'flagged' === $status ) {
				$order->add_order_note( __( 'WABEK: this order is waiting for your review in the WABEK dashboard. The customer has not been asked yet.', 'wabek-whatsapp' ) );
			} else {
				/* translators: %s: order status in WABEK, e.g. awaiting_reply */
				$order->add_order_note( sprintf( __( 'WABEK: WhatsApp confirmation requested (%s).', 'wabek-whatsapp' ), $status ) );
			}
			return;
		}
		Logger::diagnostic( 'error', 'COD order ' . $order->get_id() . ' not sent to WABEK: ' . $result['error'] );
		$tries = (int) $order->get_meta( '_wabek_wa_cod_retry' );
		$tries = $tries > 1000 ? 1 : $tries; // Up to 1.3.0 the time of the only retry was stored.
		if ( $result['retryable'] && $tries < ( 429 === (int) $result['code'] ? 5 : 1 ) ) {
			$order->update_meta_data( '_wabek_wa_cod_retry', $tries + 1 );
			$order->save_meta_data();
			Queue::later( self::HOOK, array( (int) $order_id ), Queue::delay( $result, 5 * MINUTE_IN_SECONDS ) );
			return;
		}
		if ( ! $allowed ) {
			return;
		}
		/* translators: %s: error message */
		$order->add_order_note( sprintf( __( 'WABEK: the WhatsApp confirmation could not be sent (%s).', 'wabek-whatsapp' ), sanitize_text_field( (string) $result['error'] ) ) );
		self::fall_back( $order );
	}

	/**
	 * The normal "new order" message, for an order WABEK does not ask about.
	 *
	 * @param \WC_Order $order Order.
	 * @return void
	 */
	private static function fall_back( $order ) {
		( new Notifications() )->dispatch( $order, 'new_order' );
	}
}
