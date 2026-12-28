<?php

namespace App\Http\Middleware;

use App\Support\CleanText;
use Illuminate\Foundation\Http\Middleware\TrimStrings;
use Illuminate\Support\Str;

/**
 * Cleans every text of a request, except the passwords, before anything checks or saves it: the writes that a device
 * queued before an update of the app too.
 */
class CleanStrings extends TrimStrings
{
    /**
     * @param  string  $key
     * @param  mixed  $value
     */
    protected function transform($key, $value): mixed
    {
        if (! is_string($value) || $this->shouldSkip($key, $this->except)) {
            return $value;
        }

        return Str::afterLast($key, '.') === 'contact_phone' ? CleanText::phone($value) : CleanText::clean($value);
    }
}
