<?php
declare(strict_types=1);

/**
 * Shared bootstrap supporting both repo layout (backend/public/api/v1 -> backend/src)
 * and deployed HostMonster layout (bingo/api/v1 -> bingo/src).
 */
@ini_set('display_errors', '0');

$srcDir = is_dir(dirname(__DIR__, 2) . '/src')
    ? dirname(__DIR__, 2) . '/src'
    : dirname(__DIR__, 3) . '/src';

require_once $srcDir . '/Config.php';
require_once $srcDir . '/Constants.php';
require_once $srcDir . '/Crypto.php';
require_once $srcDir . '/Totp.php';
require_once $srcDir . '/Database.php';
require_once $srcDir . '/Http.php';
require_once $srcDir . '/Auth.php';
require_once $srcDir . '/SettingsRepo.php';
require_once $srcDir . '/Mailer.php';
require_once $srcDir . '/StripeClient.php';
require_once $srcDir . '/AdminRepo.php';
require_once $srcDir . '/LibraryValidation.php';
require_once $srcDir . '/LibraryRepo.php';
require_once $srcDir . '/CatalogRepo.php';
require_once $srcDir . '/CuratedMedia.php';
require_once $srcDir . '/SessionRepo.php';
