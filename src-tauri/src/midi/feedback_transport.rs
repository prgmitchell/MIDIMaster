use super::*;

impl MidiManager {
    /// Compare actual encoded messages, including controller-specific protocols.
    pub(crate) fn meter_feedback_key(
        &self,
        binding: &Binding,
        level: f32,
    ) -> Option<(String, Vec<Vec<u8>>)> {
        self.encoded_feedback_key(binding, &self.led_feedback_send(binding, level)?)
    }

    pub(super) fn encoded_feedback_key(
        &self,
        binding: &Binding,
        send: &BindingLightFeedbackSend,
    ) -> Option<(String, Vec<Vec<u8>>)> {
        let route = self.input_routes.get(&send.device_id)?;
        let output = self.output_routes.get(&route.output_device_id)?;
        let message = build_feedback_message(
            send.channel,
            send.controller,
            send.value,
            &send.msg_type,
            if send.use_binding_protocol {
                Some(binding)
            } else {
                None
            },
            &output.output_device_name,
        );
        Some((route.output_device_id.clone(), message.physical_messages))
    }

    pub(crate) fn automatic_led_output(
        &self,
        binding: &Binding,
    ) -> Option<crate::model::MidiControl> {
        let route = self.input_routes.get(&binding.device_id)?;
        let output = self.output_routes.get(&route.output_device_id)?;
        automatic_led_control(binding, &output.output_device_name)
    }

    fn led_feedback_send(&self, binding: &Binding, level: f32) -> Option<BindingLightFeedbackSend> {
        let control = if binding.led_enabled {
            binding.led_control.as_ref()
        } else {
            binding.custom_feedback_output_control()
        };
        let device = control.map(|c| &c.device_id).unwrap_or(&binding.device_id);
        let route = self.input_routes.get(device)?;
        let output = self.output_routes.get(&route.output_device_id)?;
        binding_led_feedback_send(binding, level, &output.output_device_name)
    }

    pub(super) fn send_resolved_binding_feedback(
        &mut self,
        binding: &Binding,
        send: Option<BindingLightFeedbackSend>,
    ) -> Result<()> {
        let Some(send) = send else {
            return Ok(());
        };
        let binding_context = if send.use_binding_protocol {
            Some(binding)
        } else {
            None
        };
        self.send_feedback_inner(
            &send.device_id,
            send.channel,
            send.controller,
            send.value,
            send.msg_type,
            binding_context,
        )
    }

    pub fn send_binding_feedback(&mut self, binding: &Binding, logical_value: f32) -> Result<()> {
        self.send_value_feedback_outputs(binding, logical_value, false)
    }

    pub(crate) fn send_binding_led_feedback(
        &mut self,
        binding: &Binding,
        level: f32,
    ) -> Result<()> {
        let send = self.led_feedback_send(binding, level);
        let meter = send
            .as_ref()
            .is_some_and(|s| s.msg_type == MidiMessageType::ChannelPressure);
        self.with_forced_feedback(meter, |midi| {
            midi.send_resolved_binding_feedback(binding, send)
        })
    }

    pub fn send_binding_feedback_position(
        &mut self,
        binding: &Binding,
        physical_position: f32,
    ) -> Result<()> {
        self.send_value_feedback_outputs(binding, physical_position, true)
    }

    pub fn send_binding_light_feedback(&mut self, binding: &Binding, value: f32) -> Result<()> {
        let mut result = Ok(());
        for send in binding_light_feedback_sends(binding, value) {
            let binding_context = if send.use_binding_protocol {
                Some(binding)
            } else {
                None
            };
            if let Err(err) = self.send_feedback_inner(
                &send.device_id,
                send.channel,
                send.controller,
                send.value,
                send.msg_type,
                binding_context,
            ) {
                if result.is_ok() {
                    result = Err(err);
                }
            }
        }
        result
    }

    pub(crate) fn clear_binding_feedback(&mut self, binding: &Binding) -> Result<()> {
        if binding.is_button_binding() {
            self.send_binding_light_feedback(binding, 0.0)
        } else {
            self.send_binding_feedback_position(binding, 0.0)
        }
    }

    pub fn send_feedback(
        &mut self,
        control: &crate::bindings::BindingKey,
        value: f32,
    ) -> Result<()> {
        self.send_feedback_inner(
            &control.device_id,
            control.channel,
            control.controller,
            value,
            control.msg_type.clone(),
            None,
        )
    }

    pub(super) fn send_feedback_inner(
        &mut self,
        device_id: &str,
        channel: u8,
        controller: u8,
        value: f32,
        msg_type: MidiMessageType,
        binding: Option<&Binding>,
    ) -> Result<()> {
        if matches!(msg_type, MidiMessageType::ProgramChange) {
            run_logger::debug(
                "midi",
                "feedback_skipped_program_change",
                &format!(
                    "input_device_id={} logical_channel={} logical_controller={} logical_msg_type={:?} normalized_value={:.4}",
                    device_id, channel, controller, msg_type, value
                ),
            );
            return Ok(());
        }

        let resolved_route = self
            .input_routes
            .get(device_id)
            .map(|route| {
                (
                    route.input_device_id.clone(),
                    route.output_device_id.clone(),
                    false,
                )
            })
            .or_else(|| {
                if self.allow_single_route_fallback && self.input_routes.len() == 1 {
                    self.input_routes.values().next().map(|route| {
                        (
                            route.input_device_id.clone(),
                            route.output_device_id.clone(),
                            true,
                        )
                    })
                } else {
                    None
                }
            });

        let Some((route_input_device_id, output_device_id, used_single_route_fallback)) =
            resolved_route
        else {
            run_logger::debug(
                "midi",
                "feedback_skipped_no_route",
                &format!(
                    "input_device_id={} active_route_count={} logical_channel={} logical_controller={} logical_msg_type={:?} normalized_value={:.4}",
                    device_id,
                    self.input_routes.len(),
                    channel,
                    controller,
                    msg_type,
                    value
                ),
            );
            return Ok(());
        };
        if used_single_route_fallback {
            run_logger::debug(
                "midi",
                "feedback_route_fallback_single_active",
                &format!(
                    "requested_input_device_id={} route_input_device_id={} output_device_id={} logical_channel={} logical_controller={} logical_msg_type={:?} normalized_value={:.4}",
                    device_id,
                    route_input_device_id,
                    output_device_id,
                    channel,
                    controller,
                    msg_type,
                    value
                ),
            );
        }

        let Some(output_device_name) = self
            .output_routes
            .get(&output_device_id)
            .map(|route| route.output_device_name.clone())
        else {
            run_logger::debug(
                "midi",
                "feedback_skipped_no_output",
                &format!(
                    "input_device_id={} requested_input_device_id={} output_device_id={} logical_channel={} logical_controller={} logical_msg_type={:?} normalized_value={:.4}",
                    route_input_device_id,
                    device_id,
                    output_device_id,
                    channel,
                    controller,
                    msg_type,
                    value
                ),
            );
            return Ok(());
        };

        let feedback = build_feedback_message(
            channel,
            controller,
            value,
            &msg_type,
            binding,
            &output_device_name,
        );

        let output = self
            .output_routes
            .get_mut(&output_device_id)
            .expect("resolved output");
        if output.feedback.stage(
            &route_input_device_id,
            controller,
            &feedback.physical_messages,
            self.force_feedback,
        ) {
            self.flush_output_feedback(&output_device_id)?;
            log_feedback_sent_if_needed(
                &route_input_device_id,
                &output_device_id,
                channel,
                controller,
                &msg_type,
                &feedback,
            );
        }
        Ok(())
    }

    pub(super) fn flush_output_feedback(&mut self, output_id: &str) -> Result<()> {
        let route = self
            .output_routes
            .get_mut(output_id)
            .ok_or_else(|| anyhow!("MIDI output is disconnected"))?;
        if !route.connection_suspect {
            if let Some(connection) = &mut route.output_connection {
                if route.feedback.flush(|bytes| connection.send(bytes)).is_ok() {
                    return Ok(());
                }
                route.connection_suspect = true;
                route.connection_suspect_reason = Some("output_send_failed".to_owned());
                run_logger::warn("midi", "output_send_failed", output_id);
            }
        }
        let now = Instant::now();
        if !route.reconnect_ready(now) {
            if should_log_reconnect_skipped(
                &mut route.last_reconnect_skipped_log,
                now,
                OUTPUT_RECONNECT_SKIPPED_LOG_INTERVAL,
            ) {
                run_logger::warn("midi", "output_reconnect_skipped", output_id);
            }
            return Err(anyhow!("MIDI output {output_id} is awaiting reconnection"));
        }
        let name = route.output_device_name.clone();
        let failures = route.reconnect_failures;
        route.last_reconnect_attempt = Some(now);
        route.output_connection = None;
        let result = self
            .ensure_output_connected(output_id, Some(&name))
            .and_then(|()| {
                let route = self
                    .output_routes
                    .get_mut(output_id)
                    .expect("reconnected output");
                let connection = route
                    .output_connection
                    .as_mut()
                    .ok_or_else(|| anyhow!("MIDI output is disconnected"))?;
                route
                    .feedback
                    .flush(|bytes| connection.send(bytes))
                    .map_err(|e| anyhow!("{e}"))
            });
        match &result {
            Ok(()) => run_logger::info("midi", "output_reconnected", output_id),
            Err(error) => {
                let route = self
                    .output_routes
                    .get_mut(output_id)
                    .expect("retained output");
                route.connection_suspect = true;
                route.connection_suspect_reason = Some("output_reconnect_failed".to_owned());
                route.reconnect_failures = failures.saturating_add(1);
                run_logger::warn(
                    "midi",
                    "output_reconnect_failed",
                    &format!("output={output_id} error={error}"),
                );
            }
        }
        result
    }
}
