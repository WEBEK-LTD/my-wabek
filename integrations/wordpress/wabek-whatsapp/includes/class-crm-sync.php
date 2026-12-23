<?php
/**
 * WABEK CRM sync: abandoned carts and paid orders.
 *
 * @package Wabek\WhatsApp
 */

namespace Wabek\WhatsApp;

defined( 'ABSPATH' ) || exit;

/**
 * Sends carts and orders to the WABEK CRM (both off by default):
 *  - cart_wabek: abandoned carts go to POST /api/v1/growth/carts and WABEK sends the
 *    1–3 timed reminders of CRM → Cart recovery (the plugin's single reminder
 *    is then not used);
 *  - crm_orders: paid orders go to POST /api/v1/growth/purchases (loyalty points,
 *    coupons, referral rewards, review requests, recovered-cart revenue).
 * Calls are short and never break the checkout; one that fails for the moment is tried
 * again in the background (5, 15, 45 minutes … or as long as WABEK asks to wait).
 */
final class Crm_Sync {

	const CART_HOOK  = 'wabek_whatsapp_crm_cart';
	const ORDER_HOOK = 'wabek_whatsapp_crm_order';
	const MAX_TRIES  = 5;

	/**
	 * Registers hooks.
	 *
	 * @return void
	 */
	public function register() {
		add_action( self::CART_HOOK, array( __CLASS__, 'push_cart' ), 10, 4 );
		add_action( self::ORDER_HOOK, array( __CLASS__, 'push_order' ), 10, 3 );
		if ( Settings::is_on( 'crm_orders' ) ) {
			add_action( 'woocommerce_order_status_processing', array( __CLASS__, 'on_paid' ), 30, 2 );
			add_action( 'woocommerce_order_status_completed', array( __CLASS__, 'on_paid' ), 30, 2 );
		}
		if ( Settings::is_on( 'cart_wabek' ) ) {
			add_action( 'woocommerce_checkout_order_processed', array( __CLASS__, 'on_placed' ), 30, 3 );
			add_action( 'woocommerce_store_api_checkout_order_processed', array( __CLASS__, 'on_placed' ), 30, 1 );
		}
	}

	/**
	 * Sends an abandoned cart (row of the carts table) to WABEK, or its cancellation when
	 * the shopper took back their consent or their phone number.
	 *
	 * @param int        $id      Cart id.
	 * @param float|null $total   Cart total; null = of the cart that is open now.
	 * @param string     $seen    Retries: updated_at of the row they were for ('' = send as it is).
	 * @param int        $attempt Earlier attempts.
	 * @return void
	 */
	public static function push_cart( $id, $total = null, $seen = '', $attempt = 0 ) {
		try {
			global $wpdb;
			$table = Abandoned_Cart::table();
			$row   = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			if ( ! $row || ! in_array( $row['status'], array( 'pending', 'cancelled' ), true ) || ! Settings::has_api_key() ) {
				return;
			}
			if ( '' !== $seen && $seen !== $row['updated_at'] ) {
				return; // The cart changed since and was sent again.
			}
			$items = json_decode( (string) $row['cart'], true );
			$lines = array();
			foreach ( is_array( $items ) ? $items : array() as $item ) {
				$lines[] = array(
					'name' => isset( $item['name'] ) ? (string) $item['name'] : '',
					'qty'  => isset( $item['quantity'] ) ? (int) $item['quantity'] : 1,
				);
			}
			if ( null === $total ) {
				$total = function_exists( 'WC' ) && WC()->cart ? (float) WC()->cart->get_total( 'edit' ) : 0;
			}
			$body  = array(
				'cart_id'  => 'wc-' . (int) $row['id'],
				'source'   => 'woocommerce',
				'phone'    => ltrim( (string) $row['phone'], '+' ),
				'name'     => (string) $row['first_name'],
				'total'    => (float) $total,
				'currency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : '',
				'items'    => $lines,
				'language' => substr( (string) get_locale(), 0, 2 ),
				'cart_url' => add_query_arg(
					array(
						'wabek_wa_cart' => (int) $row['id'],
						'k'             => $row['token'],
					),
					wc_get_cart_url()
				),
			);
			if ( 'cancelled' === $row['status'] ) {
				$body = array(
					'cart_id' => 'wc-' . (int) $row['id'],
					'source'  => 'woocommerce',
					'status'  => 'cancelled',
				);
			}
			$result = ( new Api_Client() )->crm_cart( $body );
			if ( empty( $result['ok'] ) ) {
				self::retry( self::CART_HOOK, array( (int) $id, (float) $total, (string) $row['updated_at'], (int) $attempt + 1 ), $result, (int) $attempt );
				Logger::diagnostic( 'warning', 'WABEK CRM cart sync failed: ' . ( isset( $result['error'] ) ? $result['error'] : '' ) );
			}
		} catch ( \Throwable $e ) {
			Logger::diagnostic( 'error', 'WABEK CRM cart sync failed: ' . $e->getMessage() );
		}
	}

	/**
	 * Order placed (not necessarily paid): WABEK stops the cart reminders.
	 *
	 * @param \WC_Order|int $order Order or id.
	 * @return void
	 */
	public static function on_placed( $order ) {
		self::push_order( $order, 'placed' );
	}

	/**
	 * Order paid (processing / completed): points, coupons, referrals, reviews.
	 *
	 * @param int            $order_id Order id.
	 * @param \WC_Order|null $order    Order.
	 * @return void
	 */
	public static function on_paid( $order_id, $order = null ) {
		self::push_order( $order ? $order : $order_id, 'paid' );
	}

	/**
	 * Tries a failed call again later.
	 *
	 * @param string $hook    Worker.
	 * @param array  $args    Its arguments.
	 * @param array  $result  API result.
	 * @param int    $attempt Attempts before this one.
	 * @return void
	 */
	private static function retry( $hook, array $args, array $result, $attempt ) {
		if ( ! empty( $result['retryable'] ) && $attempt < self::MAX_TRIES ) {
			Queue::later( $hook, $args, Queue::delay( $result, 5 * MINUTE_IN_SECONDS * pow( 3, $attempt ) ) );
		}
	}

	/**
	 * Sends an order to WABEK once per status kind.
	 *
	 * @param \WC_Order|int $order   Order or id.
	 * @param string        $status  placed|paid.
	 * @param int           $attempt Earlier attempts.
	 * @return void
	 */
	public static function push_order( $order, $status, $attempt = 0 ) {
		try {
			$order = wc_get_order( $order );
			if ( ! $order || ! Settings::has_api_key() ) {
				return;
			}
			$meta = '_wabek_wa_crm_' . $status;
			if ( $order->get_meta( $meta ) ) {
				return;
			}
			$phone = Phone::to_e164( $order->get_billing_phone(), $order->get_billing_country() );
			if ( '' === $phone ) {
				return;
			}
			$coupons = method_exists( $order, 'get_coupon_codes' ) ? $order->get_coupon_codes() : array();
			$body    = array(
				'order_id'    => (string) $order->get_id(), // same key as the COD flow (external_id): one purchase per order
				'status'      => $status,
				'source'      => 'woocommerce',
				'phone'       => ltrim( $phone, '+' ),
				'name'        => trim( $order->get_billing_first_name() . ' ' . $order->get_billing_last_name() ),
				'amount'      => (float) $order->get_total(),
				'currency'    => $order->get_currency(),
				'coupon_code' => $coupons ? (string) reset( $coupons ) : '',
			);
			$result  = ( new Api_Client() )->crm_order( $body );
			if ( ! empty( $result['ok'] ) ) {
				$order->update_meta_data( $meta, time() );
				$order->save_meta_data();
			} else {
				self::retry( self::ORDER_HOOK, array( (int) $order->get_id(), $status, (int) $attempt + 1 ), $result, (int) $attempt );
				Logger::diagnostic( 'warning', 'WABEK CRM order sync failed: ' . ( isset( $result['error'] ) ? $result['error'] : '' ) );
			}
		} catch ( \Throwable $e ) {
			Logger::diagnostic( 'error', 'WABEK CRM order sync failed: ' . $e->getMessage() );
		}
	}
}
