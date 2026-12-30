<?php

namespace Tests\Support;

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Symfony\Component\Mime\Email;

/**
 * Real jobs, in their table, and a mail server that may be down.
 */
trait SendsQueuedEmails
{
    private function stopMailServer(): void
    {
        config(['queue.default' => 'database', 'mail.default' => 'smtp', 'mail.mailers.smtp.host' => '127.0.0.1', 'mail.mailers.smtp.port' => 1]);
    }

    private function startMailServer(): void
    {
        config(['mail.default' => 'array']);
    }

    /**
     * Each job that is due, once.
     */
    private function runDueJobs(): void
    {
        $due = DB::table('jobs')->where('available_at', '<=', now()->getTimestamp())->count();

        for ($job = 0; $job < $due; $job++) {
            Artisan::call('queue:work', ['--once' => true, '--tries' => 3]);
        }
    }

    /**
     * @return list<Email>
     */
    private function emailsTo(string $address): array
    {
        return Mail::mailer('array')->getSymfonyTransport()->messages()
            ->map(static fn ($message): Email => $message->getOriginalMessage())
            ->filter(static fn (Email $email): bool => $email->getTo()[0]->getAddress() === $address)
            ->values()
            ->all();
    }

    /**
     * The token of the link of an email.
     */
    private function tokenIn(Email $email, string $pattern): string
    {
        $this->assertSame(1, preg_match($pattern, (string) $email->getTextBody(), $matches), (string) $email->getTextBody());

        return $matches[1];
    }

    private function assertQueueHoldsNoToken(): void
    {
        $this->assertDoesNotMatchRegularExpression('/\b[A-Za-z0-9]{64}\b/', DB::table('jobs')->pluck('payload')->join(' '));
    }
}
