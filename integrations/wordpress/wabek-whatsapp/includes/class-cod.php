<?php
/**
 * Cash-on-delivery confirmation: forwards COD orders to WABEK
 * (POST /api/v1/orders). WABEK sends the customer a WhatsApp message with
 * Confirm / Cancel and, with REST API keys saved in WABEK, writes the result
 * back to the order (status + private note).
 *
 * @package Wabek\WhatsApp
 */

namespace Wabek\WhatsApp;

defined( 'ABSPATH' ) || exit;

/**
 * Sends COD orders to WABEK in the background (never during checkout).
 */
final class Cod {

	const HOOK = 'wabek_whatsapp_cod_order';

	/**
	 * Registers the background worker.
	 *
	 * @return void
	 */
	public function register() {
		add_action( self::HOOK, array( __CLASS__, 'process' ), 10, 1 );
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
	 * Sends the order to WABEK. Retried once by Action Scheduler on a network error.
	 *
	 * @param int $order_id Order id.
	 * @return void
	 */
	public static function process( $order_id ) {
		$order = wc_get_order( $order_id );
		if ( ! $order || $order->get_meta( '_wabek_wa_cod_sent' ) ) {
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
		$instance = (string) Settings::get( 'instance_id' );
		if ( '' !== $instance ) {
			$body['instance_id'] = $instance;
		}
		$result = ( new Api_Client() )->create_order( $body );
		if ( $result['ok'] ) {
			$order->update_meta_data( '_wabek_wa_cod_sent', time() );
			$order->save_meta_data();
			/* translators: %s: order status in WABEK, e.g. awaiting_reply */
			$order->add_order_note( sprintf( __( 'WABEK: WhatsApp confirmation requested (%s).', 'wabek-whatsapp' ), isset( $result['data']['order']['status'] ) ? sanitize_text_field( $result['data']['order']['status'] ) : 'ok' ) );
			return;
		}
		Logger::diagnostic( 'error', 'COD order ' . $order->get_id() . ' not sent to WABEK: ' . $result['error'] );
		if ( $result['retryable'] && ! $order->get_meta( '_wabek_wa_cod_retry' ) && function_exists( 'as_schedule_single_action' ) ) {
			$order->update_meta_data( '_wabek_wa_cod_retry', time() );
			$order->save_meta_data();
			as_schedule_single_action( time() + 5 * MINUTE_IN_SECONDS, self::HOOK, array( (int) $order_id ), Queue::GROUP );
		}
	}
}
