package com.jdy.erp;

import java.util.concurrent.atomic.AtomicInteger;
import net.bytebuddy.agent.ByteBuddyAgent;
import net.bytebuddy.agent.builder.AgentBuilder;
import net.bytebuddy.asm.Advice;
import static net.bytebuddy.matcher.ElementMatchers.*;

// Count method entries only in the test JVM. Never capture arguments or results.
public final class EncodeMeter {
    public static final AtomicInteger COUNT = new AtomicInteger();
    private static boolean installed;

    public static synchronized void install() {
        if (installed) return;
        new AgentBuilder.Default().disableClassFormatChanges()
            .with(AgentBuilder.RedefinitionStrategy.RETRANSFORMATION)
            .type(named("com.jdy.erp.system.security.PasswordHashService"))
            .transform((builder, type, loader, module, domain) ->
                builder.visit(Advice.to(EncodeMeter.class).on(named("encode").and(takesArguments(String.class)))))
            .installOn(ByteBuddyAgent.install());
        installed = true;
    }

    @Advice.OnMethodEnter
    public static void count() {
        System.out.println("T2 encode " + COUNT.incrementAndGet());
    }
}
