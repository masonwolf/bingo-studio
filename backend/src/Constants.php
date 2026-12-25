<?php
declare(strict_types=1);

namespace BingoStudio;

/**
 * Platform-wide immutable defaults kept in code rather than editable site_settings.
 */
final class Constants
{
    public const DEFAULT_MAX_CARDS_PER_PLAYER = 1;
    public const PLAYER_NAME_MAX_LENGTH = 15;
    public const SESSION_EXPIRY_HOURS = 24;
}
