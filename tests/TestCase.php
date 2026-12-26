<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

abstract class TestCase extends BaseTestCase
{
    /**
     * Builds a notification's mail in its own locale, which stays active so the mail can be rendered
     * the way the notification sender renders it.
     */
    protected function toMail(Notification $notification): MailMessage
    {
        if ($notification->locale !== null) {
            $this->app->setLocale($notification->locale);
        }

        return $notification->toMail(new AnonymousNotifiable);
    }
}
