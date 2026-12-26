<?php

declare(strict_types=1);

namespace App\Support\Auth;

use App\Models\User;
use Illuminate\Support\Facades\Cache;

/** The app is installed once it has a user. */
final class Installation
{
    private const string CACHE_KEY = 'app.installed';

    /** Asks the database: whatever opens the setup relies on this answer. */
    public static function isRequired(): bool
    {
        return User::query()->doesntExist();
    }

    /** Cheap enough for every request: a "yes" is remembered, a "no" is asked again. */
    public static function isDone(): bool
    {
        if (Cache::get(self::CACHE_KEY) === true) {
            return true;
        }

        if (self::isRequired()) {
            return false;
        }

        Cache::forever(self::CACHE_KEY, true);

        return true;
    }
}
