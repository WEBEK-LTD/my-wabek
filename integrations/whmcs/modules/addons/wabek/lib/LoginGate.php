<?php

namespace WABEK;

if (!defined('WHMCS')) {
    die('This file cannot be accessed directly');
}

/**
 * While a client's login waits for its WhatsApp code, only the code page, the
 * sign-in / sign-out pages and password reset work. Everything else of the
 * client area — also a form post, which WHMCS handles before it renders a
 * page — is sent to the code page.
 */
final class LoginGate
{
    private const SCRIPTS = ['logout.php', 'login.php', 'dologin.php', 'pwreset.php'];

    /** Called when WHMCS loads the hooks (before it handles the request) and again on every page. */
    public static function enforce(): void
    {
        $clientId = (int) ($_SESSION['uid'] ?? 0);
        if ($clientId <= 0 || PHP_SAPI === 'cli' || defined('ADMINAREA') || !Otp::loginPending()) {
            return;
        }
        if (Phone::forClient($clientId) === null && Config::bool('otp_skip_no_phone')) {
            Otp::clearLoginPending();
            return;
        }
        if (self::allows($_GET, $_POST, $_SERVER)) {
            return;
        }
        header('Location: ' . Config::systemUrl() . 'index.php?m=wabek&action=verify', true, Security::isPost() ? 303 : 302);
        exit;
    }

    /** Whether this request may be answered before the code is confirmed. */
    public static function allows(array $get, array $post, array $server): bool
    {
        $path = strtolower((string) ($server['SCRIPT_NAME'] ?? ''));
        $script = basename($path);
        if (strpos($path, '/modules/gateways/callback/') !== false) {
            return true; // signed by the payment provider, shows nothing of the client
        }

        // WHMCS 8 routes come as ?rp=/login or as index.php/login; every one given must be a sign-in route.
        $info = (string) ($server['PATH_INFO'] ?? '');
        $routes = array_filter([
            $get['rp'] ?? '',
            $post['rp'] ?? '',
            strtolower($info) === $path ? '' : $info,
        ], static function ($r) {
            return $r !== '';
        });
        if ($routes) {
            foreach ($routes as $r) {
                if ($script !== 'index.php' || !is_string($r) || strpos($r, '..') !== false
                    || !preg_match('#^/?(login|logout|password/reset|auth/provider)(/|$)#i', $r)) {
                    return false;
                }
            }
            return true;
        }
        if (in_array($script, self::SCRIPTS, true)) {
            return true;
        }
        return $script === 'index.php'
            && ($get['m'] ?? '') === 'wabek' && ($post['m'] ?? 'wabek') === 'wabek'
            && ($get['action'] ?? '') === 'verify' && ($post['action'] ?? 'verify') === 'verify';
    }
}
