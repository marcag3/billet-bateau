<?php

namespace Tests\Feature;

use Tests\TestCase;

class OctaneCaddyServiceWorkerDirectivesTest extends TestCase
{
    public function test_octane_caddy_env_includes_service_worker_allowed_directives(): void
    {
        $directives = config('octane.caddy.env.CADDY_SERVER_EXTRA_DIRECTIVES');

        $this->assertIsString($directives);
        $this->assertNotSame('', $directives);
        $this->assertStringContainsString('Service-Worker-Allowed', $directives);
        $this->assertStringContainsString('/build/app-sw.js', $directives);
    }

    /**
     * Read from the repository: a dev image built earlier holds an older copy.
     */
    public function test_the_service_worker_may_control_the_pages_and_the_web_workers(): void
    {
        $directives = (string) file_get_contents(base_path('deploy/config/caddy/server-extra-directives'));

        $this->assertSame(1, preg_match('/Service-Worker-Allowed "([^"]+)"/', $directives, $matches));
        $this->assertStringStartsWith($matches[1], '/app/');
        $this->assertStringStartsWith($matches[1], '/build/');
    }
}
