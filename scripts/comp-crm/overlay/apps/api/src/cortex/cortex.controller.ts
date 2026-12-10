import { Body, Controller, ForbiddenException, Get, Post, Req } from "@nestjs/common";
import { timingSafeEqual } from "node:crypto";
import { AllowAnonymous } from "@thallesp/nestjs-better-auth";
import type { Request } from "express";
import { CortexService } from "./cortex.service";

function equalSecret(actual: string, expected: string): boolean {
	const left = Buffer.from(actual);
	const right = Buffer.from(expected);
	return left.length === right.length && timingSafeEqual(left, right);
}

function loopback(address: string | undefined): boolean {
	return !!address && (address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1");
}

@Controller("internal/cortex")
export class CortexController {
	constructor(private readonly cortex: CortexService) {}

	private authorize(request: Request): void {
		const expected = process.env.CORTEX_BRIDGE_SECRET?.trim();
		const actual = request.headers.authorization ?? "";
		if (!expected || !loopback(request.socket.remoteAddress) || !equalSecret(actual, `Bearer ${expected}`)) {
			throw new ForbiddenException("Cortex bridge authorization failed.");
		}
	}

	@Post("rpc")
	@AllowAnonymous()
	rpc(@Req() request: Request, @Body() body: unknown) {
		this.authorize(request);
		return this.cortex.rpc(body);
	}

	@Get("health")
	@AllowAnonymous()
	health(@Req() request: Request) {
		this.authorize(request);
		return { ok: true };
	}

	@Post("model-sync")
	@AllowAnonymous()
	modelSync(@Req() request: Request, @Body() body: unknown) {
		this.authorize(request);
		return this.cortex.modelSync(body);
	}
}
