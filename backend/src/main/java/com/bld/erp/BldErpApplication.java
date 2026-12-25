package com.bld.erp;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class BldErpApplication {

	public static void main(String[] args) {
		SpringApplication.run(BldErpApplication.class, args);
	}

}
