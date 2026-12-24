<?php
/**
 * WABEK for WHMCS — the WhatsApp code after login cannot be bypassed.
 *
 *   php integrations/whmcs/tests/login-gate.php --illuminate=/path/to/vendor/autoload.php
 *
 * In-memory SQLite like consent-sync.php; the WABEK API is a stand-in that
 * accepts the code 123456. Exit code 0 when every check passes.
 */

declare(strict_types=1);

error_reporting(E_ALL & ~E_DEPRECATED & ~E_USER_DEPRECATED);
define('WHMCS', true);
$opt = getopt('', ['illuminate:']);
$autoload = (string) ($opt['illuminate'] ?? '');
if ($autoload === '' || !is_file($autoload)) {
    fwrite(STDERR, "login-gate: --illuminate=/path/to/vendor/autoload.php (illuminate/database) is required\n");
    exit(2);
}
require $autoload;

use Illuminate\Database\Capsule\Manager;
use Illuminate\Database\Schema\Blueprint;

$db = new Manager();
$db->addConnection(['driver' => 'sqlite', 'database' => ':memory:', 'prefix' => '']);
$db->setAsGlobal();
class_alias(Manager::class, 'WHMCS\\Database\\Capsule');
function logActivity($m)
{
}
function generate_token($t = 'plain')
{
    return 'tok';
}
function encrypt($s)
{
    return $s;
}
function decrypt($s)
{
    return $s;
}
$_SESSION = [];
require realpath(__DIR__ . '/../modules/addons/wabek') . '/bootstrap.php';
eval('namespace WABEK; class ApiClient {
    public static function make() { return new self(); }
    public function otpSend() { return new ApiResponse(200, ["success" => true, "otpId" => "otp-" . mt_rand()], "", false); }
    public function otpVerify($id, $code) { return new ApiResponse(200, $code === "123456" ? ["valid" => true] : ["valid" => false, "reason" => "Invalid OTP"], "", false); }
}');

use WABEK\Client\ClientController;
use WABEK\Config;
use WABEK\Consent;
use WABEK\Lang;
use WABEK\LoginGate;
use WABEK\Otp;
use WABEK\Phone;
use WABEK\Schema;
use WHMCS\Database\Capsule;

$passes = 0;
$fails = [];
function check(bool $ok, string $what): void
{
    global $passes, $fails;
    $ok ? $passes++ : $fails[] = $what;
    if (!$ok) {
        fwrite(STDERR, "FAIL: $what\n");
    }
}

$s = Capsule::schema();
$s->create('tblclients', function (Blueprint $t) {
    $t->increments('id');
    $t->string('phonenumber')->default('');
    $t->string('country', 2)->default('');
});
$s->create('tblcustomfields', function (Blueprint $t) {
    $t->increments('id');
    foreach (['type', 'fieldname', 'fieldtype', 'adminonly', 'required', 'showorder', 'showinvoice'] as $c) {
        $t->string($c)->default('');
    }
    $t->integer('relid')->default(0);
    $t->text('description')->nullable();
    $t->text('fieldoptions')->nullable();
    $t->text('regexpr')->nullable();
    $t->integer('sortorder')->default(0);
    $t->timestamp('created_at')->nullable();
    $t->timestamp('updated_at')->nullable();
});
$s->create('tblcustomfieldsvalues', function (Blueprint $t) {
    $t->increments('id');
    $t->integer('fieldid');
    $t->integer('relid');
    $t->text('value');
});
foreach (['tblconfiguration', 'tbladdonmodules'] as $table) {
    $s->create($table, function (Blueprint $t) {
        $t->string('module')->default('');
        $t->string('setting');
        $t->text('value');
    });
}
Capsule::table('tblconfiguration')->insert(['setting' => 'SystemURL', 'value' => 'https://example.test/']);
Capsule::table('tblclients')->insert(['phonenumber' => '+966.501234567', 'country' => 'SA']);
Schema::install();

foreach (['otp_mode' => 'login', 'otp_resend_seconds' => '0', 'otp_per_hour' => '20', 'otp_max_attempts' => '3'] as $k => $v) {
    Config::set($k, $v);
}
Config::flush();
Lang::init([]);

$HOME = '+966501234567';
$OTHER = '+905321234569';
$ctl = new ClientController([]);
$post = new ReflectionMethod($ctl, 'post');
$post->setAccessible(true);
$do = static function (string $action, array $fields = []) use ($ctl, $post): void {
    $_POST = $fields;
    $post->invoke($ctl, 1, $action);
    $_POST = [];
};
$login = static function (): void {
    $_SESSION = ['uid' => 1];
    Otp::markLoginPending();
};
$row = static function (string $purpose, string $phone): int {
    return (int) Capsule::table(Otp::TABLE)->insertGetId(['client_id' => 1, 'phone' => $phone, 'purpose' => $purpose, 'remote_id' => 'r', 'attempts' => 0, 'status' => 'sent', 'ip' => '', 'created_at' => date('Y-m-d H:i:s'), 'expires_at' => date('Y-m-d H:i:s', time() + 600)]);
};

// ── Number change, opt-outs and settings are closed while the code is open ──
$login();
$do('otp_change', ['new_phone' => $OTHER]);
check(Capsule::table(Otp::TABLE)->count() === 0 && !isset($_SESSION['wabek_otp_target']), 'no code goes to a new number');
foreach (['unsubscribe', 'use_profile', 'login_code_off', 'login_code_on', 'otp_change_cancel', ''] as $a) {
    $do($a);
    check(Otp::loginPending(), "'$a' does not open the login");
}
check(!Consent::state(1, false)['opted_out'], 'the WhatsApp choice did not change');

// ── Only a login code sent to the client's own number opens the login ──────
foreach ([['change', $OTHER], ['verification', $HOME], ['login', $OTHER]] as [$purpose, $phone]) {
    $_SESSION['wabek_otp_request'] = $row($purpose, $phone);
    $do('otp_verify', ['code' => '123456']);
    check(Otp::loginPending() && Phone::forClient(1) === $HOME, "a $purpose code of $phone does not open the login");
}
$_SESSION['wabek_otp_target'] = $OTHER;
$do('otp_send');
$sent = Capsule::table(Otp::TABLE)->orderBy('id', 'desc')->first();
check($sent->purpose === 'login' && $sent->phone === $HOME, 'the code goes to the known number');
$do('otp_verify', ['code' => '000000']);
check(Otp::loginPending(), 'a wrong code keeps the login closed');
$r = Otp::verify(1, (int) $sent->id, '123456', 'login');
check($r['ok'], 'the right code is accepted: ' . json_encode($r));
Otp::clearLoginPending();
check(!Otp::loginPending(), 'the login is open');

// ── Tries ──────────────────────────────────────────────────────────────
$id = $row('login', $HOME);
for ($i = 0; $i < 3; $i++) {
    Otp::verify(1, $id, '000000', 'login');
}
check(Otp::verify(1, $id, '123456', 'login')['ok'] === false, 'no fourth try');

// ── Optional mode: the choice of each account counts, also after another one ──
Config::set('otp_mode', 'optional');
Config::flush();
$login();
$_SESSION['uid'] = 2;
check(!Otp::loginPending(), 'an account without the choice is open');
Otp::setClientLoginChoice(1, true);
$_SESSION['uid'] = 1;
check(Otp::loginPending(), 'another account of the same person asks for its code');

// ── Which requests pass ────────────────────────────────────────────────
$is = static function (bool $want, string $script, array $get = [], array $post = [], string $info = ''): void {
    check(LoginGate::allows($get, $post, ['SCRIPT_NAME' => $script, 'PATH_INFO' => $info]) === $want, ($want ? 'open: ' : 'closed: ') . $script . $info . ' ' . json_encode([$get, $post]));
};
$verify = ['m' => 'wabek', 'action' => 'verify'];
$is(true, '/index.php', $verify);
$is(true, '/billing/index.php', $verify, ['wb_action' => 'otp_verify', 'code' => '1']);
$is(true, '/index.php', $verify, [], '/index.php');
$is(true, '/logout.php');
$is(true, '/index.php', ['rp' => '/login/challenge']);
$is(true, '/index.php', [], [], '/password/reset/begin');
$is(true, '/modules/gateways/callback/stripe.php');
$is(false, '/index.php');
$is(false, '/index.php', ['m' => 'wabek']);
$is(false, '/index.php', ['m' => 'other', 'action' => 'verify']);
$is(false, '/index.php', $verify, ['m' => 'other']);
$is(false, '/index.php', $verify + ['rp' => '/account/contacts']);
$is(false, '/index.php', $verify, ['rp' => '/user/profile']);
$is(false, '/index.php', ['rp' => '/login'], [], '/account/users');
$is(false, '/index.php', ['rp' => '/login/../account/users']);
$is(false, '/index.php', ['rp' => '/loginas']);
$is(false, '/clientarea.php', ['action' => 'details'], ['save' => 'true', 'phonenumber' => $OTHER]);
$is(false, '/clientarea.php', $verify, ['save' => 'true']);
$is(false, '/clientarea.php', ['rp' => '/login', 'action' => 'details']);
$is(false, '/clientarea.php', ['action' => 'details'], [], '/login');
$is(false, '/dl.php', ['type' => 'i']);

echo 'login-gate: ' . $passes . ' passed, ' . count($fails) . " failed\n";
exit($fails ? 1 : 0);
